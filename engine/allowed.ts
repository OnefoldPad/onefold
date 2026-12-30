// Rule 10, and nothing more: no sexual words about children. (Nude pictures are found by the picture model.)
import { plain } from "./words.ts";

const YOUNG = "child children childs kid kids minor minors underage preteen preteens toddler toddlers infant infants schoolgirl schoolgirls schoolboy schoolboys loli lolis lolita shota jailbait teen teens baby babies boy boys girl girls".split(" ");
const SEXUAL = "sex sexy porn porno nude nudes naked xxx erotic hentai rape fuck fucking blowjob boobs tits pussy cock dick milf onlyfans nsfw molest molester orgy horny anal cum".split(" ");
const NEVER = "loli lolicon lolita shota shotacon jailbait pedo pedos pedophile pedophilia childporn cp0rn kiddieporn".split(" ");
/** Words that are harmless beside a sexual word, because grown people use them for grown people. */
const MILD = new Set(["baby", "babies", "boy", "boys", "girl", "girls"]);

export function forbidden(text: string): boolean {
  const words = plain(text).split(" "), joined = words.join("");
  if (NEVER.some((w) => words.includes(w) || (w.length > 6 && joined.includes(w)))) return true;
  const young = YOUNG.filter((w) => !MILD.has(w) && (words.includes(w) || (w.length > 6 && joined.includes(w))));
  // short words count only as whole words or glued to the other one ("kidsex"), so that "analytics for kids" passes
  return young.length > 0 && SEXUAL.some((w) => words.includes(w) || (w.length > 4 && joined.includes(w))) || YOUNG.some((y) => SEXUAL.some((w) => words.some((x) => x.includes(y + w) || x.includes(w + y))));
}
