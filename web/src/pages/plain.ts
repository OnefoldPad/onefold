// Pages that only have words: the shared header, and the side list that follows the reader.
import { $$ } from "../dom.ts";
import { start } from "../ui.ts";

start();
const links = $$<HTMLAnchorElement>(".dc-side a[href^='#']"), parts = links.map((l) => document.getElementById(l.hash.slice(1))!);
if (links.length) {
  const mark = () => {
    const end = innerHeight + scrollY >= document.body.scrollHeight - 4;
    let at = end ? parts.length - 1 : 0;
    if (!end) parts.forEach((p, i) => p.getBoundingClientRect().top < 140 && (at = i));
    links.forEach((l, i) => l.classList.toggle("on", i === at));
  };
  addEventListener("scroll", mark, { passive: true });
  mark();
}
