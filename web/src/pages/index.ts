import { menu, theme } from "../ui.ts";
import { fly } from "../birds.ts";
import { board } from "../board.ts";
import "../home.js";

theme();
menu();
board();
const by = (id: string) => document.getElementById(id);
fly(by("heroScene"), document.querySelector(".hero"), ".hero-copy h1,.hero-copy p,.hero-copy .cta", { most: 54, big: 88, gap: 24_000 });
fly(by("closeScene"), by("close"), ".close-copy h2,.close-copy p,.close-copy .cta", { most: 34, big: 80, gap: 30_000 });
