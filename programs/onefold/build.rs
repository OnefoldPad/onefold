// Turns config/rules.json into constants, so the program and the website can never disagree about a number.
use std::{env, fs, path::Path};

fn main() {
    let file = "../../config/rules.json";
    println!("cargo:rerun-if-changed={file}");
    let rules: serde_json::Value = serde_json::from_str(&fs::read_to_string(file).unwrap()).unwrap();
    // How a fee is shared: your own file, or the example while there is none.
    let own = "../../config/shares.json";
    let example = "../../config/shares.example.json";
    println!("cargo:rerun-if-changed={own}");
    println!("cargo:rerun-if-changed={example}");
    let shares_file = if Path::new(own).exists() { own } else { example };
    if shares_file == example {
        println!("cargo:warning=config/shares.json is missing, building with the example values");
    }
    let shares: serde_json::Value = serde_json::from_str(&fs::read_to_string(shares_file).unwrap()).unwrap();
    let share = |path: &str| shares.pointer(path).and_then(|v| v.as_u64()).unwrap_or_else(|| panic!("{path} is missing in {shares_file}"));
    let get = |path: &str| rules.pointer(path).and_then(|v| v.as_u64()).unwrap_or_else(|| panic!("{path} is missing in rules.json"));
    let table = [
        ("QUIET_DAYS", "/quiet/days"),
        ("VOTE_DAYS", "/vote/days"),
        ("WAIT_DAYS", "/vote/waitDays"),
        ("SETTLE_DAYS", "/vote/settleWithinDays"),
        ("TURNOUT_BPS", "/vote/turnoutBps"),
        ("LINK_FEE_BPS", "/fees/linkFeeBps"),
        ("NAME_MAX", "/launch/nameMaxBytes"),
        ("TICKER_MAX", "/launch/tickerMaxBytes"),
        ("URI_MAX", "/launch/uriMaxBytes"),
        ("PLAN_MAX", "/plan/maxBytes"),
        ("GROUP_MAX_DAYS", "/group/maxDays"),
    ];
    let mut out = String::new();
    for (name, path) in table {
        out += &format!("pub const {name}: u64 = {};\n", get(path));
    }
    for (name, path) in [("POOL_SHARE_BPS", "/partnerShareOfProjectSideBps"), ("LINK_SHARE_BPS", "/partnerShareOfLinkFeeBps")] {
        out += &format!("pub const {name}: u64 = {};\n", share(path));
    }
    // A partner must always earn less than the trade paid.
    assert!(share("/partnerShareOfLinkFeeBps") <= 9000, "a link must cost more than it pays back");
    // The handover asks for the lead's position in the full pool, which has to be at least a third of it.
    assert!(share("/leadShareOfPoolSidePct") >= 34, "the lead's part has to be at least 34 percent");
    let pool_side = 80; // Meteora keeps 20 percent of every trading fee
    let lead = pool_side * share("/leadShareOfPoolSidePct") * 100;
    let partner = pool_side * (100 - share("/leadShareOfPoolSidePct")) * share("/partnerShareOfProjectSideBps") / 100;
    let rebate = 4 * 10_000; // Meteora gives a referrer 20 percent of its own 20 percent
    assert!(lead + partner + rebate <= 900_000, "lead and partner together must earn less than the fee");
    fs::write(Path::new(&env::var("OUT_DIR").unwrap()).join("rules.rs"), out).unwrap();
}
