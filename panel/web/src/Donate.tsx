// The donation goal of the next release: a small card in the menu, a row in the settings, and
// the dialog both open. The form is posted by the browser, in a new tab, to the address the
// panel was built with (panel/src/donate.rs); neither this server nor its API sees it.
import { useEffect, useId, useState } from "react";
import { api } from "./api";
import type { Donate, Goal } from "./api";
import { More } from "./Choice";
import { useApp } from "./store";
import { Card, Dialog, Icon, Seg } from "./ui";

const ISSUES = "https://github.com/Erfan-XRay/Kariz/issues";
const HIDDEN = "kariz.goalHidden";
const VERSION = "kariz.version";

/** A version like 3.0.0-beta.2 keeps its order inside a Persian sentence. */
const ltr = (s: string) => `⁦${s}⁩`;

type Kind = "feature" | "bug" | "other";

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // storage may be blocked; the card just comes back
  }
}

/** Where donations go and the open goal, asked again now and then (the panel keeps the answer for hours). */
export function useDonate(enabled: boolean): Donate | null {
  const [donate, setDonate] = useState<Donate | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const load = () =>
      api
        .donate()
        .then((d) => alive && setDonate(d))
        .catch(() => {});
    void load();
    const id = setInterval(load, 30 * 60000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [enabled]);
  return donate;
}

/** After an update, once: a word that the next release has a goal. */
export function useGoalAfterUpdate(current: string | undefined, goal: Goal | null | undefined) {
  const { t, toast } = useApp();
  useEffect(() => {
    if (!current) return;
    const before = stored(VERSION);
    if (before === current) return;
    // Without a goal nothing is said, now or later.
    if (before && goal && stored(HIDDEN) !== goal.version) toast(t("don.after", { v: ltr(current), next: goal.version }));
    if (!before || goal !== undefined) store(VERSION, current);
  }, [current, goal]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Whole dollars without decimals, others with two. */
function useUsd() {
  const { num } = useApp();
  return (n: number) => `$${num(n, Number.isInteger(n) ? 0 : 2)}`;
}

/** How much of the goal is there, in words. */
export function GoalSums({ goal }: { goal: Goal }) {
  const { t } = useApp();
  const usd = useUsd();
  if (goal.raised >= goal.goal) return <>{t("don.full")}</>;
  return (
    <>
      <bdi>{usd(goal.raised)}</bdi> {t("don.of")} <bdi>{usd(goal.goal)}</bdi>
    </>
  );
}

function Channel({ goal }: { goal: Goal }) {
  const pct = Math.min(100, (goal.raised / goal.goal) * 100);
  return (
    <span className="goal">
      <span className={`goal-bed ${pct >= 100 ? "is-full" : ""}`} aria-hidden="true">
        <i style={{ width: `${pct}%` }} />
      </span>
      <span className="goal-sums">
        <GoalSums goal={goal} />
      </span>
    </span>
  );
}

/** The card at the foot of the menu, on a wide screen. Closing it hides this goal, not the next. */
export function GoalCard({ goal, onOpen }: { goal: Goal; onOpen: () => void }) {
  const { t } = useApp();
  const [hidden, setHidden] = useState(() => stored(HIDDEN));
  if (hidden === goal.version) return null;
  return (
    <div className="goal-card">
      <button type="button" className="goal-open" onClick={onOpen}>
        <b>{t("don.goal", { v: goal.version })}</b>
        <Channel goal={goal} />
        <span className="goal-go">
          {t("don.support")}
          <Icon name="chevron" size={14} />
        </span>
      </button>
      <button
        type="button"
        className="goal-x"
        aria-label={t("don.hide")}
        title={t("don.hide")}
        onClick={() => {
          store(HIDDEN, goal.version);
          setHidden(goal.version);
        }}
      >
        <Icon name="x" size={14} />
      </button>
    </div>
  );
}

/** Settings > Updates: always there, also when the card is hidden. */
export function DonateSection({ goal, onOpen }: { goal: Goal | null; onOpen: () => void }) {
  const { t } = useApp();
  return (
    <Card title={t("don.title")}>
      <div className="set-row">
        <div>
          <h3>{goal ? t("don.goal", { v: goal.version }) : t("don.any")}</h3>
          <p>{t("don.text")}</p>
          {goal && <Channel goal={goal} />}
        </div>
        <div className="ctl">
          <button className="btn btn-ghost btn-sm" type="button" onClick={onOpen}>
            {t("don.support")}
          </button>
        </div>
      </div>
    </Card>
  );
}

/** Whether `text` is an amount of a dollar or more, in Persian or Latin digits. The Worker reads it the same way. */
function amountOk(text: string): boolean {
  const s = text
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/٫/g, ".")
    .replace(/[\s$,٬]/g, "");
  return /^\d{1,8}(\.\d{1,2})?$/.test(s) && Number(s) >= 1;
}

export function DonateDialog({ url, goal, version, onClose }: { url: string; goal: Goal | null; version: string; onClose: () => void }) {
  const { t, lang, toast } = useApp();
  const id = useId();
  const [amount, setAmount] = useState("5");
  const [kind, setKind] = useState<Kind>("feature");
  const [message, setMessage] = useState("");
  const [bad, setBad] = useState(false);
  return (
    <Dialog
      title={goal ? t("don.goalTitle", { v: goal.version }) : t("don.title")}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-ghost btn-sm" type="button" onClick={onClose}>
            {t("cancel")}
          </button>
          <button className="btn btn-primary btn-sm" type="submit" form={id}>
            {t("don.go")}
          </button>
        </>
      }
    >
      <form
        id={id}
        className="donate-form"
        method="post"
        action={`${url}/`}
        target="_blank"
        rel="noopener noreferrer"
        noValidate
        onSubmit={(e) => {
          if (!amountOk(amount)) {
            e.preventDefault();
            setBad(true);
            document.getElementById(`${id}-amount`)?.focus();
            return;
          }
          toast(t("don.opened"));
          // The browser takes the form after this handler: it must still be on the page then.
          setTimeout(onClose, 200);
        }}
      >
        {goal && (
          <div>
            <Channel goal={goal} />
            {goal.raised < goal.goal && <p className="muted small">{t("don.rule", { v: goal.version })}</p>}
          </div>
        )}
        <div className="field">
          <label htmlFor={`${id}-amount`}>{t("don.amount")}</label>
          <input
            id={`${id}-amount`}
            className="text"
            name="amount"
            type="text"
            inputMode="decimal"
            dir="ltr"
            autoComplete="off"
            maxLength={20}
            value={amount}
            aria-invalid={bad || undefined}
            aria-describedby={`${id}-least`}
            onChange={(e) => {
              setAmount(e.target.value);
              setBad(false);
            }}
          />
          <p id={`${id}-least`} className={bad ? "err" : "help"} role={bad ? "alert" : undefined}>
            {t(bad ? "don.amountBad" : "don.least")}
          </p>
        </div>
        <input type="hidden" name="lang" value={lang} />
        <input type="hidden" name="panel" value={version} />
        <input type="hidden" name="kind" value={kind} />
        <More title={t("don.note")} note={message.trim() ? t("don.noteOn") : t("don.noteText")}>
          <div className="donate-note">
            <Seg
              value={kind}
              label={t("don.kind")}
              options={[
                ["feature", t("don.feature")],
                ["bug", t("don.bug")],
                ["other", t("don.other")],
              ]}
              onChange={setKind}
            />
            {kind === "bug" && (
              <p className="muted small">
                {t("don.bugFree")}{" "}
                <a href={ISSUES} target="_blank" rel="noopener noreferrer">
                  GitHub
                </a>
              </p>
            )}
            <div className="field">
              <label htmlFor={`${id}-message`}>{t("don.message")}</label>
              <textarea id={`${id}-message`} className="text" name="message" dir="auto" maxLength={1000} value={message} onChange={(e) => setMessage(e.target.value)} aria-describedby={`${id}-promise`} />
              <p id={`${id}-promise`} className="help">
                {t("don.promise")}
              </p>
            </div>
            <div className="field">
              <label htmlFor={`${id}-contact`}>{t("don.contact")}</label>
              <input id={`${id}-contact`} className="text" name="contact" type="text" dir="auto" autoComplete="off" maxLength={100} placeholder="@" />
            </div>
          </div>
        </More>
        <p className="muted small">{t("don.sent", { v: ltr(version) })}</p>
      </form>
    </Dialog>
  );
}
