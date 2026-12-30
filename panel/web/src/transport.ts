import type { MuxSpec } from "./api";

/** The transports a person chooses from. `tcp` with mux on is the core's `tcpmux`; with mux off, plain `tcp`. */
export const TRANSPORTS = ["auto", "tcp", "ws", "wss", "quic", "kcp", "paqet"] as const;

/** Transports where mux can be turned off (`auto` and `quic` always multiplex). */
export const MUX_OPTIONAL = ["tcp", "ws", "wss", "kcp", "paqet"];

/** A tunnel's core transport (and mux settings) as the form shows them: a transport and whether mux is on. */
export function splitTransport(core: string, mux?: MuxSpec | null): { transport: string; mux: boolean } {
  if (core === "tcpmux") return { transport: "tcp", mux: true };
  if (core === "tcp") return { transport: "tcp", mux: false };
  return { transport: core, mux: mux?.enabled ?? true };
}

/** The form's transport and mux switch as the core's transport, and the `enabled` to write (left out where the default is right). */
export function joinTransport(transport: string, mux: boolean): { core: string; enabled?: boolean } {
  if (transport === "tcp") return { core: mux ? "tcpmux" : "tcp" };
  if (!mux && MUX_OPTIONAL.includes(transport)) return { core: transport, enabled: false };
  return { core: transport };
}

/** The ports a management link uses on `port` (TCP and UDP, and the next one), for a firewall: all of them for auto, else the one transport's. */
export function linkPorts(port: number, transport: string): string {
  if (transport === "auto") return `TCP ${port}, UDP ${port}, TCP ${port + 1}, UDP ${port + 1}`;
  if (transport === "kcp") return `UDP ${port}`;
  if (transport === "quic") return `UDP ${port + 1}`;
  if (transport === "wss") return `TCP ${port + 1}`;
  return `TCP ${port}`;
}

/** Whether `host` and `port` can be where the panel dials a server (reverse): an IP address or a host name, and a port with one after it. */
export function reverseOk(host: string, port: string): boolean {
  const h = host.trim();
  return /^[A-Za-z0-9.\-:\[\]]{1,253}$/.test(h) && /^\d{1,5}$/.test(port.trim()) && +port >= 1 && +port <= 65534;
}

/** The transports of a smart tunnel that names none (the core's own list). */
export const SMART_CORE = ["tcpmux", "kcp", "ws"];

/** Where a smart tunnel on `port` has each of its transports, like `UDP 3081`. */
export const smartPort = (kind: string, port: number): string => `${["kcp", "quic"].includes(kind) ? "UDP" : "TCP"} ${port + smartOffset(kind)}`;
const smartOffset = (kind: string): number => (kind === "wss" ? 2 : ["ws", "quic"].includes(kind) ? 1 : 0);

/** How many ports after its own a tunnel takes. */
export const portsAfter = (transport: string, kinds: string[] = []): number => (transport === "auto" ? Math.max(...(kinds.length ? kinds : SMART_CORE).map(smartOffset)) : 0);

/** The ports of a smart tunnel, for a firewall. */
export const smartPorts = (kinds: string[], port: string, lang: string): string =>
  (kinds.length ? kinds : SMART_CORE).map((k) => `\u2066${smartPort(k, +port)}\u2069`).join(lang === "fa" ? "، " : ", ");

/** Whether a version is `min` or newer (`3.1.0-beta.2`, `v3.1.0`); a beta is older than its release, and what is not a version is not. */
export function releaseAtLeast(version: string, min: string): boolean {
  const parts = (v: string) => {
    const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-\D*(\d+))?/.exec(v.trim());
    return m && [+m[1], +m[2], +m[3], m[4] === undefined ? Infinity : +m[4]];
  };
  const [a, b] = [parts(version), parts(min)];
  if (!a || !b) return false;
  const at = a.findIndex((x, i) => x !== b[i]);
  return at < 0 || a[at] > b[at];
}

/** `host:port`, an IPv6 address in brackets. */
export const hostPort = (host: string, port: number | string) => (host.includes(":") && !host.startsWith("[") ? `[${host}]:${port}` : `${host}:${port}`);

/** What the panel calls the core's `auto`: the tunnel that picks its own transport and address. */
export const SMART = "smart";

/** A transport's name on a button. */
export const transportName = (transport: string): string => (transport === "auto" ? SMART : transport);

/** The transport as a list shows it: `tcpmux` is just tcp, and a smart (`auto`) tunnel says what it uses now. */
export function transportLabel(core: string, via?: string | null): string {
  if (core === "auto") return via ? `${SMART} → ${via.replace(/tcpmux/g, "tcp")}` : SMART;
  return core === "tcpmux" ? "tcp" : core === "tcp" ? "tcp · no mux" : core;
}
