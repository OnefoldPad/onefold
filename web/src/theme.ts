// Runs before the first paint, so that nobody sees the wrong theme flash up.
let t: string | null = null;
try {
  t = new URLSearchParams(location.search).get("theme") ?? localStorage.getItem("onefold-theme");
} catch { /* a private window */ }
if (t === "dark" || t === "light") document.documentElement.dataset.theme = t;
document.documentElement.classList.add("js");
