import type { ServerInfo } from "./api";
import { useApp } from "./store";
import { releaseAtLeast } from "./transport";

/** What a smart tunnel uses when nothing else is written (the core's own list). */
const DEFAULT = ["tcpmux", "kcp", "ws"];
/** What a new one gets: QUIC as well, as the last to be tried. */
export const SMART_NEW = [...DEFAULT, "quic"];
/** The first version that can use QUIC in a smart tunnel. */
const SINCE = "3.1.0-beta.1";

/** The servers of a tunnel that are too old for QUIC in it. */
export const tooOldForQuic = (servers: ServerInfo[], ids: string[]): ServerInfo[] => servers.filter((s) => ids.includes(s.id) && !releaseAtLeast(s.version, SINCE));

/** The transports to send: none for another transport, and none for the core's own list. */
export const smartOf = (kinds: string[], transport: string): string[] | undefined => (transport !== "auto" || kinds.length === 0 || kinds.join() === DEFAULT.join() ? undefined : kinds);

/** QUIC as one of the transports of a smart tunnel. */
export function SmartQuic({ value, onChange, old, port }: { value: string[]; onChange: (kinds: string[]) => void; old: ServerInfo[]; port: string }) {
  const { t } = useApp();
  const on = value.includes("quic");
  const kinds = value.length ? value : DEFAULT;
  return (
    <div className="field">
      <label className="check">
        <input
          type="checkbox"
          checked={on}
          disabled={!on && old.length > 0}
          aria-describedby="smart-quic-help"
          onChange={(e) => onChange(e.target.checked ? [...kinds, "quic"] : kinds.filter((k) => k !== "quic"))}
        />{" "}
        {t("smart.quic")}
      </label>
      <span className="help" id="smart-quic-help">
        {old.length > 0 ? t("smart.quicOld", { server: old.map((s) => s.name).join(", "), v: SINCE }) : t("smart.quicHelp", { port: String(+port + 1) })}
      </span>
    </div>
  );
}
