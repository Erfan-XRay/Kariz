// Runs before the panel's own code: the look the address asks for, and the demo's API.
//   ?lang=en|fa    the language (Persian if it is left out)
//   ?theme=dawn|night    the theme (the docs site's own if it is left out, else Night)
import { install } from "./api";

const query = new URLSearchParams(location.search);
const one = (key: string, allowed: string[], otherwise: string) => {
  const v = query.get(key);
  return v && allowed.includes(v) ? v : otherwise;
};
try {
  const lang = one("lang", ["fa", "en"], "fa");
  const site = localStorage.getItem("kariz-site-theme") === "dawn" ? "dawn" : "night";
  localStorage.setItem("kariz.lang", lang);
  localStorage.setItem("kariz.theme", one("theme", ["night", "dawn"], site));
} catch {
  // storage may be blocked: the panel then opens in Persian and Night
}

// Inside a page of the docs, Back leaves that page: the demo's screens are not steps of its history.
if (window.parent !== window) history.pushState = history.replaceState.bind(history);

// The password, under the sign-in form each time that screen comes up.
const note = document.querySelector<HTMLTemplateElement>("#demo-note")!;
new MutationObserver(() => {
  const form = document.querySelector(".login-form");
  if (form && !form.querySelector(".demo-note")) form.append(note.content.cloneNode(true));
}).observe(document.getElementById("root")!, { childList: true, subtree: true });

install();
