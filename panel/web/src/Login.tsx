import { useCallback, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import { ApiError, api } from "./api";
import { copyText } from "./clipboard";
import { useApp } from "./store";
import { ChannelLink, Copyright, Icon, Seg } from "./ui";
import { GO_MS } from "./gallery";
import { GalleryScene } from "./GalleryScene";
import type { Scene } from "./GalleryScene";
import logo from "./logo.svg";

/** The token in what the user pasted: a whole link, or just its 64 characters. */
export function tokenIn(text: string): string | null {
  const m = text.match(/#t=([0-9a-f]{64})/i) ?? text.match(/\b([0-9a-f]{64})\b/i);
  return m ? m[1].toLowerCase() : null;
}

const LINK_COMMAND = "kariz-manager panel link";

type T = (key: string, vars?: Record<string, string | number>) => string;

/** What to tell the user when signing in failed. */
export function loginError(e: unknown, link: boolean, t: T, num: (n: number) => string): string {
  if (e instanceof ApiError && e.code === "locked") {
    const secs = Number(e.body.retry_after ?? 900);
    return t("login.locked", { m: num(Math.max(1, Math.ceil(secs / 60))) });
  }
  if (e instanceof ApiError && e.code === "wrong") return t(link ? "login.wrongLink" : "login.wrong", { n: num(Number(e.body.tries_left ?? 0)) });
  return t("login.error");
}

export function Login({
  hasPassword,
  initialError = "",
  onSignedIn,
}: {
  hasPassword: boolean;
  /** Why a link in the address did not sign in, if one was there. */
  initialError?: string;
  onSignedIn: (csrf: string) => void;
}) {
  const { t, lang, setLang, theme, setTheme, low, num } = useApp();
  const [mode, setMode] = useState<"password" | "link">(hasPassword && !initialError ? "password" : "link");
  const [password, setPassword] = useState("");
  const [shown, setShown] = useState(false);
  const [caps, setCaps] = useState(false);
  const [linkText, setLinkText] = useState("");
  const [error, setError] = useState(initialError);
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [shake, setShake] = useState(0);
  const [copied, setCopied] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const scene = useRef<Scene>(null);
  const still = low || matchMedia("(prefers-reduced-motion: reduce)").matches;

  // The server said yes. Before the dashboard opens, check that the browser kept the
  // session cookie: some (Safari over a self-signed certificate) drop it silently, and the
  // panel would then send the user straight back here with no word why.
  const succeed = useCallback(
    async (csrf: string) => {
      const kept = await api.session().then((s) => s.authenticated, () => false);
      if (!kept) {
        setBusy(false);
        setShake((n) => n + 1);
        setError(t("login.noCookie"));
        return;
      }
      setLeaving(true);
      // On along the gallery to the light, if the scene is a living one; a still one has no way.
      setTimeout(() => onSignedIn(csrf), scene.current?.go() ? GO_MS - 180 : still ? 0 : 260);
    },
    [onSignedIn, t, still],
  );

  const fail = (message: string) => {
    setBusy(false);
    setShake((n) => n + 1);
    setError(message);
    scene.current?.refuse();
    requestAnimationFrame(() => input.current?.focus());
  };

  const signInWithLink = async (text: string) => {
    const token = tokenIn(text);
    if (!token) return fail(t(text.trim() ? "login.notLink" : "login.emptyLink"));
    setBusy(true);
    setError("");
    try {
      const { csrf } = await api.loginWithLink(token);
      await succeed(csrf);
    } catch (e) {
      fail(loginError(e, true, t, num));
    }
  };

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (busy || leaving) return;
    if (mode === "link") return signInWithLink(linkText);
    if (!password) return fail(t("login.empty"));
    setBusy(true);
    setError("");
    try {
      const { csrf } = await api.login(password);
      await succeed(csrf);
    } catch (e) {
      fail(loginError(e, false, t, num));
    }
  };

  const switchTo = (m: "password" | "link") => {
    setMode(m);
    setError("");
    requestAnimationFrame(() => input.current?.focus());
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => setCaps(e.getModifierState?.("CapsLock") ?? false);
  const hint = mode === "link" ? (hasPassword ? t("login.linkHint") : t("login.noPassword")) : "";

  return (
    <section id="login" className={`screen is-on ${leaving ? "is-leaving" : ""}`} aria-labelledby="login-title">
      <GalleryScene ref={scene} night={theme === "night"} rtl={lang === "fa"} still={still} />
        <div className="login-top">
          <div className="brand">
            <img src={logo} alt="" />
            <span>Kariz</span>
          </div>
          <div className="chip-group">
            <button className="chip" type="button" onClick={() => setLang(lang === "fa" ? "en" : "fa")}>
              {lang === "fa" ? "English" : "فارسی"}
            </button>
            <button
              className="chip"
              type="button"
              aria-label={t("a11y.theme", { theme: t(theme === "night" ? "theme.dawn" : "theme.night") })}
              title={t("a11y.theme", { theme: t(theme === "night" ? "theme.dawn" : "theme.night") })}
              onClick={() => setTheme(theme === "night" ? "dawn" : "night")}
            >
              <Icon name={theme === "night" ? "sun" : "moon"} size={20} />
            </button>
            <ChannelLink variant="chip" />
          </div>
        </div>

      <div className="login-card">
        <form className="login-form" onSubmit={submit} noValidate aria-busy={busy}>
        <div className="login-head">
          <h1 className="login-title" id="login-title">
            {t("login.heading")}
          </h1>
          <p className="login-sub">{t("login.sub")}</p>
        </div>

        {hasPassword && (
          <Seg
            label={t("login.how")}
            value={mode}
            options={[
              ["password", t("login.tabPassword")],
              ["link", t("login.tabLink")],
            ]}
            onChange={switchTo}
          />
        )}

        <div key={`${mode}-${shake}`} className={`login-field ${shake ? "shake" : ""}`}>
          <label className="field-label" htmlFor="pw">
            {mode === "password" ? t("login.password") : t("login.linkLabel")}
          </label>
          <div className="login-input" dir={mode === "link" ? "ltr" : undefined}>
            {mode === "password" ? (
              <input
                ref={input}
                className="input mono"
                id="pw"
                type={shown ? "text" : "password"}
                autoComplete="current-password"
                autoFocus
                value={password}
                aria-invalid={!!error}
                aria-describedby="pw-err pw-hint"
                onKeyUp={onKey}
                onKeyDown={onKey}
                onChange={(e) => {
                  setPassword(e.target.value);
                  scene.current?.drop();
                  setError("");
                }}
              />
            ) : (
              <input
                ref={input}
                className="input mono"
                id="pw"
                type="text"
                dir="ltr"
                autoComplete="off"
                autoFocus
                spellCheck={false}
                placeholder="https://…/#t=…"
                value={linkText}
                aria-invalid={!!error}
                aria-describedby="pw-err pw-hint"
                onChange={(e) => {
                  setLinkText(e.target.value);
                  scene.current?.drop();
                  setError("");
                  // A whole link pasted in needs no button.
                  if (!busy && !leaving && linkText === "" && tokenIn(e.target.value)) void signInWithLink(e.target.value);
                }}
              />
            )}
            {mode === "password" && (
              <button className="icon-btn" type="button" aria-label={t(shown ? "login.hide" : "login.show")} aria-pressed={shown} onClick={() => setShown((v) => !v)}>
                <Icon name={shown ? "eyeOff" : "eye"} size={20} />
              </button>
            )}
          </div>
          <p className="field-error" id="pw-err" role="alert">
            {error}
          </p>
          <p className="field-hint" id="pw-hint">
            {!error && mode === "password" && caps ? <span className="caps">{t("login.caps")}</span> : !error ? hint : ""}
          </p>
        </div>

        <button className={`btn btn-primary btn-block ${busy ? "is-busy" : ""}`} type="submit" disabled={busy || leaving}>
          {busy && <span className="spinner" aria-hidden="true" />}
          <span>{busy ? t(mode === "link" ? "login.checking" : "login.signing") : t("login.enter")}</span>
        </button>

        {mode === "link" && (
          <div className="login-foot">
            <p>{t("login.foot")}</p>
            <button
              type="button"
              className={`login-cmd ${copied ? "done" : ""}`}
              dir="ltr"
              aria-label={t("copy.label", { what: t("login.cmd"), value: LINK_COMMAND })}
              onClick={() =>
                void copyText(LINK_COMMAND).then((ok) => {
                  setCopied(ok);
                  if (ok) setTimeout(() => setCopied(false), 1600);
                })
              }
            >
              <span>{LINK_COMMAND}</span>
              <Icon name={copied ? "check" : "copy"} size={18} />
            </button>
          </div>
        )}
        </form>
        <Copyright />
      </div>
    </section>
  );
}
