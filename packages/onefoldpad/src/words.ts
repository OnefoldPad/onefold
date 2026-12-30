// The same answers in plain words, for the terminal and for agents.
import type { Check, Details, Token } from "./index.ts";

/** Names of tokens come from strangers: signs that could move the cursor, colour the screen or turn the text around are taken out. */
export const safe = (s: unknown) => String(s ?? "").replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").replace(/\s+/g, " ").trim();
export const count = (n: number) => Math.round(n).toLocaleString("en-US");
export const usd = (n: number) => (n >= 1e9 ? `$${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(2)}M` : n >= 1000 ? `$${(n / 1000).toFixed(1)}K` : `$${n < 1 ? Number(n.toPrecision(3)) : n.toFixed(2)}`);
export const day = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 10);

export const line = (t: Token) => `${safe(t.name)} $${safe(t.ticker)}, ${t.holders === null ? "holders unknown" : `${count(t.holders)} holders`}, worth ${usd(t.worth)}, live since ${day(t.bornAt)}`;
export const alike = (m: Check["matches"][number]) => {
  const parts = (["name", "ticker", "picture", "meaning"] as const).flatMap((k) => (m[k] === "same" ? [`same ${k}`] : m[k] === "near" ? [`close ${k}`] : []));
  return parts.join(", ") || "a little alike";
};
export const verdict = (c: Check) => ({
  launch: "New. Onefold knows no live token with this idea.",
  appeal: "Something close is live. If yours is another idea, say why with an appeal.",
  join: "This already exists. You can join the first token as a partner.",
})[c.can];

export function checkText(c: Check): string {
  const out = [verdict(c)];
  if (c.first && c.can !== "launch") out.push("", "First token", `  ${line(c.first)}`, `  ${c.first.mint}`, `  ${c.first.page}`);
  const rest = c.matches.filter((m) => c.can === "launch" || m.token.mint !== c.first?.mint).slice(0, 5);
  if (rest.length) out.push("", "Also alike", ...rest.map((m) => `  ${safe(m.token.name)} $${safe(m.token.ticker)} (${alike(m)})`));
  out.push("", `Compared with ${count(c.compared.tokens)} live tokens.${c.complete ? "" : " No picture was given, so only words were compared."}`);
  if (c.compared.missed.length) out.push(`Did not answer this time: ${c.compared.missed.map(safe).join(", ")}.`);
  return out.join("\n");
}
export function tokenText(t: Details): string {
  const out = [line(t), t.mint, t.page, "", `Price ${usd(t.price)}, ${t.change >= 0 ? "+" : ""}${t.change.toFixed(1)}% in 24 hours, liquidity ${usd(t.liquidity)}`];
  if (t.about) out.push("", safe(t.about));
  if (t.partners) out.push("", `${count(t.partners)} ${t.partners === 1 ? "partner" : "partners"}`);
  if (t.copies.length) out.push("", "Copies", ...t.copies.slice(0, 10).map((c) => `  ${line(c)}`));
  return out.join("\n");
}
