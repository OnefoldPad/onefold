use anchor_lang::prelude::*;

/// The few settings that somebody can change. None of them reaches people's tokens or earnings.
#[account]
#[derive(InitSpace)]
pub struct Settings {
    pub admin: Pubkey,
    pub next_admin: Pubkey,
    /// Receives the project's own part of the fees.
    pub treasury: Pubkey,
    /// The key that signs check results. It signs nothing else and holds nothing.
    pub checker: Pubkey,
    /// The curve that new tokens start on.
    pub curve: Pubkey,
    /// Seconds in a day, so that everybody can see that a real program uses real days.
    pub day: i64,
    pub bump: u8,
}

/// One token launched on Onefold. This account is also the pool's creator and the owner of the token's
/// name and picture, so both follow whoever is written down as the lead.
#[account]
#[derive(InitSpace)]
pub struct Token {
    pub mint: Pubkey,
    pub lead: Pubkey,
    pub last_seen: i64,
    pub launched_at: i64,
    pub named_at: i64,
    /// How many old names there are.
    pub past: u32,
    pub applications: u32,
    /// Collected for the lead and not taken out yet.
    pub lead_due: u64,
    pub lead_total: u64,
    /// Written down for partners and not taken out yet.
    pub partners_due: u64,
    /// The token that looked similar when this one was launched after an appeal.
    pub similar: Pubkey,
    pub key: [u8; 16],
    pub bump: u8,
    #[max_len(32)]
    pub name: String,
    #[max_len(10)]
    pub ticker: String,
    #[max_len(120)]
    pub uri: String,
}

/// One idea, one entry: the address comes from the normalised name and ticker.
#[account]
#[derive(InitSpace)]
pub struct Idea {
    pub mint: Pubkey,
    pub at: i64,
}

/// A name that a token had before. Never deleted.
#[account]
#[derive(InitSpace)]
pub struct PastName {
    pub mint: Pubkey,
    pub number: u32,
    pub from: i64,
    pub until: i64,
    pub lead: Pubkey,
    #[max_len(32)]
    pub name: String,
    #[max_len(10)]
    pub ticker: String,
    #[max_len(120)]
    pub uri: String,
}

/// One wallet's partnership in one token.
#[account]
#[derive(InitSpace)]
pub struct Partner {
    pub mint: Pubkey,
    pub wallet: Pubkey,
    /// Earned in the token's own pool, waits in the token's vault.
    pub pool_due: u64,
    /// Earned through a link to a token from elsewhere, waits in this account.
    pub link_due: u64,
    pub taken: u64,
    /// Fees that other wallets paid through the link. The ranking uses this number.
    pub fees: u64,
    pub volume: u64,
    pub trades: u32,
    pub since: i64,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum Stage {
    Voting,
    Waiting,
    Done,
}

/// Somebody asks to lead a quiet token.
#[account]
#[derive(InitSpace)]
pub struct Application {
    pub mint: Pubkey,
    pub number: u32,
    pub applicant: Pubkey,
    pub opened_at: i64,
    pub vote_ends: i64,
    pub hand_over_at: i64,
    /// Tokens outside the pool when the vote opened.
    pub outside: u64,
    pub yes: u64,
    pub no: u64,
    pub voters: u32,
    pub stage: Stage,
    pub bump: u8,
    #[max_len(280)]
    pub plan: String,
}

#[account]
#[derive(InitSpace)]
pub struct Vote {
    pub application: Pubkey,
    pub voter: Pubkey,
    pub amount: u64,
    pub yes: bool,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum GroupStage {
    Open,
    Running,
    Done,
}

/// Holders of a copy who swap into the first token together.
#[account]
#[derive(InitSpace)]
pub struct Group {
    pub copy: Pubkey,
    pub first: Pubkey,
    pub starter: Pubkey,
    pub number: u64,
    /// Lowest price: `floor` first tokens for `cap` copies.
    pub floor: u64,
    pub cap: u64,
    pub joined: u64,
    pub received: u64,
    pub runs_at: i64,
    pub ends_at: i64,
    pub people: u32,
    pub stage: GroupStage,
    /// Set while the swap is running.
    pub before: u64,
    pub needed: u64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Ticket {
    pub group: Pubkey,
    pub owner: Pubkey,
    pub amount: u64,
}

#[event]
pub struct Launched {
    pub mint: Pubkey,
    pub lead: Pubkey,
    pub similar: Pubkey,
}

#[event]
pub struct Traded {
    pub mint: Pubkey,
    pub trader: Pubkey,
    pub partner: Pubkey,
    pub buy: bool,
    pub lamports: u64,
    pub tokens: u64,
    pub fee: u64,
    pub earned: u64,
}

#[event]
pub struct LinkFeePaid {
    pub mint: Pubkey,
    pub trader: Pubkey,
    pub partner: Pubkey,
    pub fee: u64,
    pub earned: u64,
}

#[event]
pub struct Renamed {
    pub mint: Pubkey,
    pub number: u32,
}

#[event]
pub struct LeadChanged {
    pub mint: Pubkey,
    pub from: Pubkey,
    pub to: Pubkey,
}

#[event]
pub struct GroupMoved {
    pub group: Pubkey,
    pub joined: u64,
    pub received: u64,
}
