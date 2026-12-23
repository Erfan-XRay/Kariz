// The loading screen that is in the page before this code is (../boot). Here it is told what to
// say while the panel looks up the session, and taken away when a screen stands behind it.

interface BootScreen {
  say: (text: string, label?: string, act?: () => void) => void;
  end: () => boolean;
}

const screen = () => (window as { karizBoot?: BootScreen }).karizBoot;

/** A line under the scene; empty: none. */
export const bootSay = (text: string) => screen()?.say(text);

/** Says what is wrong, and waits: until the button is pressed, or for `ms`. */
export const bootRetry = (text: string, label: string, ms: number) =>
  new Promise<void>((resolve) => {
    screen()?.say(text, label, resolve);
    setTimeout(resolve, ms);
  });

let left = false;

/**
 * Hands over to the screen that is up now. It first waits for that screen's letters and its
 * picture, if it has one, but never for long: most often they are there already.
 */
export async function bootDone(to: "login" | "app") {
  const el = document.getElementById("boot");
  if (left || !el) return;
  left = true;
  void document.body.offsetHeight; // laid out now, so the browser knows which fonts it needs
  const picture = document.querySelector<HTMLImageElement>(".gallery img");
  await Promise.race([
    Promise.allSettled([document.fonts?.ready, picture?.decode()]),
    new Promise((r) => setTimeout(r, 600)),
  ]);
  if (screen()?.end() === false) return;
  el.classList.add("is-off", `to-${to}`);
  setTimeout(() => el.remove(), 700);
}
