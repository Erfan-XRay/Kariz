// The hero of the front page: a walk through a qanat. It is the scene of the panel's sign-in page
// (panel/web/src/gallery.ts, copied here by scripts/prepare.mjs); scrolling walks along the
// gallery, from well to well, while the words change, until it is dark and the page goes on.
//
// The still picture is there first. It stays under reduced motion and low power, and where the
// graphics card cannot draw the scene; then it comes a little nearer as the page scrolls.
import { aimFor, slideFor, startGallery } from "./panel/gallery";
import type { Gallery } from "./panel/gallery";

const root = document.documentElement;
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
// "1" is low power on, "0" is motion on even when the system asks for less; no value follows the system.
const isStill = () => root.dataset.low === "1" || (root.dataset.low !== "0" && reduced.matches);
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));

/** How far the walk goes. The words of a stop come between two wells, where it is dark enough to read them. */
const FAR = 28;
/** Where on the scroll each group of words comes and goes: the title, then the three stops. */
const STOPS = [
  [-1, 0.13],
  [0.2, 0.38],
  [0.44, 0.62],
  [0.68, 0.86],
];

export function startHero(section: HTMLElement) {
  const box = section.querySelector<HTMLElement>("[data-gallery]")!;
  const words = [...section.querySelectorAll<HTMLElement>("[data-stop]")];
  const top = document.querySelector<HTMLElement>("[data-over]");
  const rtl = root.dir === "rtl";
  let run: Gallery | null = null;
  let at = 0;
  let seen = true;
  let drip = 0;

  const read = () => {
    const still = isStill();
    const room = section.offsetHeight - innerHeight;
    at = still || room <= 0 ? 0 : clamp((scrollY - section.offsetTop) / room);
    // Steps, so that nothing is laid out: only opacity and transforms follow the scroll.
    box.style.setProperty("--near", at.toFixed(4));
    box.style.opacity = String(1 - clamp((at - 0.88) / 0.11));
    words.forEach((el, i) => {
      const [from, to] = STOPS[i];
      const k = Math.min(clamp((at - from) / 0.05), clamp((to - at) / 0.05));
      el.style.opacity = String(k);
      el.style.setProperty("--away", String(at > to - 0.05 ? k - 1 : 1 - k));
      el.toggleAttribute("inert", k < 0.5);
    });
    if (top) {
      const over = scrollY < section.offsetTop + section.offsetHeight - 90;
      top.classList.toggle("is-over", over);
      // Over the gallery it is always dark, so the bar there is the night one in both themes.
      if (over) top.dataset.theme = "night";
      else delete top.dataset.theme;
    }
  };
  const place = () => {
    box.style.setProperty("--slide", `${slideFor(box.clientWidth, box.clientHeight, rtl)}%`);
    read();
  };

  const stop = () => {
    clearInterval(drip);
    run?.stop();
    run = null;
    box.classList.remove("is-live");
    box.querySelector("canvas")?.remove();
  };
  const start = () => {
    stop();
    read();
    if (isStill()) return;
    // A new canvas each time: one whose context was given up cannot be used again.
    const canvas = document.createElement("canvas");
    box.append(canvas);
    run = startGallery(canvas, {
      night: root.dataset.theme !== "dawn",
      aim: () => aimFor(box.clientWidth, box.clientHeight, rtl),
      walk: () => at * FAR,
      seen: () => seen && at < 0.985,
      onReady: () => box.classList.add("is-live"),
      onGiveUp: stop,
    });
    if (!run) return stop();
    drip = window.setInterval(() => seen && !document.hidden && run?.drop(), 3400);
  };

  new IntersectionObserver(([e]) => (seen = e.isIntersecting)).observe(section);
  new ResizeObserver(place).observe(box);
  addEventListener("scroll", read, { passive: true });
  section.addEventListener("pointerdown", () => run?.drop());
  // The theme and the low-power switch are attributes of the page: whoever changes them, the scene follows.
  let was = "";
  const follow = () => {
    const now = `${root.dataset.theme} ${isStill()}`;
    if (now === was) return;
    was = now;
    start();
  };
  new MutationObserver(follow).observe(root, { attributeFilter: ["data-theme", "data-low"] });
  reduced.addEventListener("change", follow);
  place();
  follow();
  section.classList.add("ready");
}
