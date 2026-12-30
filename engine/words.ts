// Names and tickers: taking away everything people add or change to make a copy look new, and measuring how close two words are.

/** Letters from other alphabets, and signs, that look like a Latin letter. */
const LOOKALIKE: Record<string, string> = {};
for (const [latin, others] of Object.entries({
  a: "аαɑ∂@ª", b: "ЬьВвβ฿ƅ", c: "сϲƈ¢©ⅽ", d: "ԁđɗⅾ", e: "еєεℯ℮€ɛ", f: "ƒϝ", g: "ɡցǥ", h: "һнћℎ", i: "іιıӏ¡ǀ|ⅰ", j: "јϳ", k: "кκĸ", l: "ⅼłℓ",
  m: "мⅿ", n: "пηոл", o: "оοօσ०௦○●ø", p: "рρ", q: "ԛզ", r: "гɾя", s: "ѕ$§ꜱ", t: "тτŧ†", u: "υսцµ", v: "ѵνⅴ", w: "ԝωшщѡ", x: "хχ×ⅹ", y: "уүγч", z: "ᴢʐ",
})) for (const o of others) LOOKALIKE[o] = latin;

const DIGIT: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b" };

/** Lower case, one alphabet, no accents, no invisible signs, words separated by one space. */
export function plain(text: string): string {
  let s = text.normalize("NFKC").replace(/^[\s$]+/, "").toLowerCase().normalize("NFD").replace(/[\p{M}\p{Cf}\p{Cc}]/gu, "");
  // Map look-alikes only where the word also has Latin letters or is made of nothing but look-alikes; real words in other alphabets stay.
  s = s.replace(/[\p{L}\p{N}\p{S}|@¡§†ª×]+/gu, (word) => {
    const signs = [...word];
    const known = signs.every((c) => /[a-z0-9]/.test(c) || LOOKALIKE[c] !== undefined);
    return known ? signs.map((c) => LOOKALIKE[c] ?? c).join("") : word;
  });
  return s.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** Digits that stand for letters, but only inside a word: "p3pe" yes, "2027" and "404" no. */
const digits = (word: string) =>
  /[a-z]/.test(word) && /\d/.test(word) && !/^\d+[a-z]{1,2}$/.test(word) ? word.replace(/[013457 8]/g, (d) => DIGIT[d] ?? d) : word;

/** Words that people add to a name without changing the idea. */
const EXTRA = new Set(
  ("the a an of on in by official officially real original originals og first only true legit genuine authentic verified new old classic retro next gen version edition "
    + "coin coins token tokens memecoin meme memes crypto currency solana sol chain spl cto community takeover relaunch relaunched reborn return returns again reloaded "
    + "v1 v2 v3 v4 2 3 0 1 ii iii iv plus pro max ultra mega super mini official1 fun pump club gang army world dao fi finance").split(" "),
);
const VERSION = /^(v\d+|\d+(\.\d+)?|\d+x)$/;

/** The words that carry the idea. Falls back to all words when nothing would be left. */
export function core(text: string): string[] {
  const words = plain(text.replace(/(\d)\.(\d)/g, "$1$2")).split(" ").filter(Boolean).map(digits);
  const kept = words.filter((w) => !EXTRA.has(w) && !(words.length > 1 && VERSION.test(w)));
  return kept.length ? kept : words;
}

/** One string without spaces and without doubled letters. Two texts with the same `tight` form are the same name. */
export const tight = (text: string): string => core(text).map((w) => w.replace(/(\p{L})\1+/gu, "$1")).join("");
/** For tickers: as `tight`, but nothing counts as an added word except a version or "real" at an end. */
export const tightTicker = (text: string): string => {
  const s = plain(text.replace(/(\d)\.(\d)/g, "$1$2")).replaceAll(" ", "");
  const cut = s.replace(/^(real|the|og)(?=\p{L}{3})/u, "").replace(/(?<=\p{L}{3})(v?\d|20|coin|token|sol|cto)$/u, "");
  return digits(cut).replace(/(\p{L})\1+/gu, "$1");
};

/** How many single changes turn one word into the other. Swapping two neighbours is one change. Stops counting above `most`. */
export function distance(a: string, b: string, most = 3): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let two: number[] = [], one = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let least = i;
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1];
      let v = Math.min(one[j]! + 1, row[j - 1]! + 1, one[j - 1]! + (same ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, two[j - 2]! + 1);
      row.push(v);
      if (v < least) least = v;
    }
    if (least > most) return most + 1;
    two = one;
    one = row;
  }
  return one[b.length]!;
}
const swapped = (a: string, b: string) => a !== b && a.length === b.length && [...a].sort().join("") === [...b].sort().join("");
const near = (a: string, b: string) => distance(a, b, 2) <= (Math.min(a.length, b.length) >= 8 ? 2 : Math.min(a.length, b.length) >= 5 ? 1 : 0);

export type Alike = "same" | "near" | "no";

/** `same`: the same name after normalising, or with a small typing trick. `near`: one is a part of the other, or most words are shared. */
export function names(a: string, b: string): Alike {
  const [x, y] = [tight(a), tight(b)];
  if (!x || !y) return "no";
  if (x === y) return "same";
  const short = Math.min(x.length, y.length);
  const [p, q] = [core(a), core(b)];
  // Letters swapped, or one letter changed in a longer word: the same thing to the eye. In a name of several words only
  // the word that differs is looked at, so that "Night Train" and "Night Rain" stay two names.
  const odd = p.length === q.length ? p.map((w, i) => [w, q[i]!] as const).filter(([v, w]) => v !== w) : [];
  const [v, u] = odd.length === 1 ? odd[0]! : [x, y];
  const size = Math.min(v.length, u.length);
  const other = v.length === u.length && v[0] !== u[0] && !swapped(v, u); // another first letter makes another word: Dogecoin, Hogecoin
  if (!other && distance(v, u, 1) === 1 && (size >= 7 || (size >= 5 && swapped(v, u)) || (size >= 6 && v.length !== u.length))) return "same";
  if (near(x, y)) return "near";
  const [few, many] = p.length <= q.length ? [p, q] : [q, p];
  const shared = few.filter((w) => many.some((v) => v === w || (w.length >= 5 && near(w, v)))).length;
  if (shared === few.length && few.join("").length >= 4) return "near";
  if (shared >= 2 && shared * 2 >= many.length) return "near";
  return "no";
}

export function tickers(a: string, b: string): Alike {
  const [x, y] = [tightTicker(a), tightTicker(b)];
  if (!x || !y) return "no";
  if (x === y) return "same";
  const short = Math.min(x.length, y.length);
  if (short >= 4 && swapped(x, y) && distance(x, y, 1) === 1) return "same";
  if (short >= 5 && distance(x, y, 1) === 1) return "near";
  if (short >= 4 && (x.startsWith(y) || y.startsWith(x)) && Math.abs(x.length - y.length) <= 2) return "near";
  return "no";
}

/** Ordinary words that everybody uses. Sharing only one of these never stops a launch. */
const ORDINARY = new Set(
  ("ai agent ape army baby bad bag ball ban bank banana based bear beast best big bird bit black block blue boat bomb bonk bot box boy brain bread bro bull bunny burn buy cake candy car cash cat "
    + "chad chill chicken china christmas city cloud coffee cool cow crab cry cute dad dance dark data day dead dev diamond dog doge dollar dragon dream drop duck eagle earth easy egg elephant elon "
    + "energy evil eye face fart fast fat fire fish flip flow fly food fox free friend frog future game gem ghost giga girl goat god gold good green guy happy hat heart hero hippo hodl holy home "
    + "hope horse hot house human ice internet island job joke just king kid kitty lamb legend lemon life light lion little lol long lord love luck lucky machine mad magic man market mars master "
    + "meow milk mind money monkey monster moon mouse music ninja nothing number orange panda paper party peace penguin people pig pizza play pop power president protocol pudgy puppy queen rabbit rain "
    + "rat red rich robot rocket run sad santa sea shark shit sigma silver sky sleep smart smile snake snow space spider star stone street strong sun swap tiger time toad tree trump turbo turtle uncle "
    + "usa vibe wall war water wave whale white wif wild win wolf woman wood work wow year yes zero zoo").split(" "),
);
export const ordinary = (word: string, usedBy = 0) => word.length <= 2 || ORDINARY.has(word) || usedBy >= 6;
