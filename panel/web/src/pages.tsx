import { useEffect, useMemo, useRef, useState } from "react";
import { ApiError, api, kindLabel } from "./api";
import type { GreJoin, LinkKind, LinkTransport, PanelAddresses, ServerInfo, SessionRow } from "./api";
import { bytesPerSec, pairTunnels, rateParts } from "./derive";
import type { Route } from "./App";
import { paletteNow } from "./draw";
import { startMap } from "./scene-map";
import type { MapData, MapHit } from "./scene-map";
import { useApp } from "./store";
import { BackupDialog, RestoreDialog } from "./Extras";
import { TelegramSection } from "./Telegram";
import { AutoRestartDialog } from "./AutoRestart";
import { ServerFixDialog } from "./ServerFix";
import { useNetworks } from "./Networks";
import { NewGreLinkFields, greJoinError, linkIpOk, networkOfKind, panelEnd } from "./GreLink";
import { AgentPortField, agentPortError, agentPortOf, agentPortOk } from "./AgentPort";
import { ArrangeServers, arranged } from "./Arrange";
import { More, noteOf, pairOf } from "./Choice";
import { hostPort, linkPorts, reverseOk, transportLabel } from "./transport";
import { ServerUsageDialog, ServerUsageLine, UsageSettingsRows } from "./Usage";
import { Card, CodeBlock, CopyValue, Dialog, Icon, Menu, Odo, QanatLoader, Seg, Sep, Skeleton, Sparkline, StatePill, useAgo } from "./ui";

// ---------------------------------------------------------------- the map

const stateKey = { up: "st.up", down: "st.down", off: "st.off" } as const;

// The total throughput and connections of the last few minutes, kept while the panel is open
// (every reading of the servers adds one), for the small lines under the big numbers.
const throughput: number[] = [];
const connections: number[] = [];
let lastReading: ServerInfo[] | null = null;

/** "**2** of 3 servers" with its numbers set strong. */
const rich = (s: string) => s.split("**").map((x, i) => (i % 2 ? <b key={i}>{x}</b> : x));

export function MapPage({
  servers,
  loaded,
  navigate,
  outdated,
  onUpdateServers,
}: {
  servers: ServerInfo[];
  loaded: boolean;
  navigate: (to: Route) => void;
  outdated: number;
  onUpdateServers: () => void;
}) {
  const { t, num, low } = useApp();
  const ago = useAgo();
  const canvas = useRef<HTMLCanvasElement>(null);
  const band = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<MapHit | null>(null);
  const tunnels = useMemo(() => pairTunnels(servers), [servers]);
  // The scene reads the latest data and settings without restarting.
  const data = useRef<MapData>({ servers: [], tunnels: [] });
  const lowRef = useRef(low);
  const hint = useRef("");
  hint.current = t("map.hint");
  const nav = useRef(navigate);
  nav.current = navigate;
  data.current = {
    servers: servers.map((s) => ({ id: s.id, name: s.name, sub: s.local ? t("role.local") : `${s.arch} · ${s.version}`, st: s.online ? ("up" as const) : ("down" as const) })),
    tunnels: tunnels
      .filter((x) => x.paired)
      .map((x) => {
        const r = rateParts(x.rate);
        return {
          id: x.name,
          a: x.entry!.server.id,
          b: x.exit!.server.id,
          st: x.state,
          rate: x.rate,
          label: x.title,
          value: x.state === "up" ? `${num(r.value, r.decimals)} ${r.unit}` : t(stateKey[x.state]),
        };
      }),
  };
  lowRef.current = low;

  useEffect(() => {
    if (!canvas.current) return;
    return startMap(canvas.current, {
      data: () => data.current,
      palette: paletteNow,
      low: () => lowRef.current,
      rtl: () => document.documentElement.dir === "rtl",
      hint: () => hint.current,
      onHover: setTip,
      onOpen: (hit) => nav.current(hit.kind === "tunnel" ? { page: "tunnels", tunnel: hit.id } : { page: "servers" }),
    });
    // the canvas is there only once the first reading came
  }, [loaded]);

  const up = tunnels.filter((x) => x.state === "up");
  const total = up.reduce((n, x) => n + x.rate, 0);
  const conns = up.reduce((n, x) => n + x.connections, 0);
  if (loaded && servers !== lastReading) {
    lastReading = servers;
    throughput.push(total);
    connections.push(conns);
    if (throughput.length > 72) {
      throughput.shift();
      connections.shift();
    }
  }
  const rate = rateParts(total);
  const online = servers.filter((s) => s.online);
  const offline = servers.filter((s) => !s.online);
  const hot = online.filter((s) => (s.health?.cpu_pct ?? 0) > 85);
  const broken = tunnels.filter((x) => x.state === "down");
  const blocked = tunnels.filter((x) => x.blocked);
  const crowded = tunnels.filter((x) => !x.blocked && x.capacity && x.capacity.streams >= x.capacity.max * 0.8);
  const maxRate = Math.max(1, ...tunnels.map((x) => x.rate));
  const hoveredServer = tip?.kind === "server" ? servers.find((s) => s.id === tip.id) : undefined;
  const hoveredTunnel = tip?.kind === "tunnel" ? tunnels.find((x) => x.name === tip.id) : undefined;
  const bandW = band.current?.clientWidth ?? 800;
  const bandH = band.current?.clientHeight ?? 360;
  // Above the pointer in the lower half of the map, and for a server chosen with a finger, so
  // its tunnels stay in sight.
  const tipUp = !!tip && (tip.y > bandH / 2 || (tip.touch && tip.kind === "server"));

  if (!loaded) {
    return (
      <div className="page is-on">
        <div className="card">
          <div className="map-wait">
            <QanatLoader />
          </div>
        </div>
        <Skeleton rows={2} height={120} />
      </div>
    );
  }

  const attention: { key: string; tone: "danger" | "warn"; icon: string; text: string; action?: [string, () => void] }[] = [
    ...broken.map((x) => ({
      key: `t-${x.name}`,
      tone: "danger" as const,
      icon: "tunnels",
      text: t("att.broken", { name: x.title }),
      action: [t("att.open"), () => navigate({ page: "tunnels", tunnel: x.name })] as [string, () => void],
    })),
    ...blocked.map((x) => ({
      key: `b-${x.name}`,
      tone: "danger" as const,
      icon: "tunnels",
      text: t("att.blocked", { name: x.title }),
      action: [t("att.open"), () => navigate({ page: "tunnels", tunnel: x.name })] as [string, () => void],
    })),
    ...crowded.map((x) => ({
      key: `f-${x.name}`,
      tone: "warn" as const,
      icon: "tunnels",
      text: t("att.crowded", { name: x.title, n: num(Math.round(((x.capacity?.streams ?? 0) / (x.capacity?.max ?? 1)) * 100)) }),
      action: [t("att.open"), () => navigate({ page: "tunnels", tunnel: x.name })] as [string, () => void],
    })),
    ...offline.map((s) => ({
      key: `s-${s.id}`,
      tone: "danger" as const,
      icon: "servers",
      text: s.seen_secs != null ? t("att.offlineSeen", { name: s.name, ago: ago(s.seen_secs) }) : t("att.offline", { name: s.name }),
      action: [t("att.servers"), () => navigate({ page: "servers" })] as [string, () => void],
    })),
    ...hot.map((s) => ({
      key: `c-${s.id}`,
      tone: "warn" as const,
      icon: "cpu",
      text: t("att.cpu", { name: s.name, n: num(Math.round(s.health?.cpu_pct ?? 0)) }),
    })),
    ...(outdated > 0
      ? [{ key: "upd", tone: "warn" as const, icon: "update", text: t(outdated === 1 ? "att.outdated1" : "att.outdated", { n: num(outdated) }), action: [t("upd.serversGo"), onUpdateServers] as [string, () => void] }]
      : []),
  ];

  const danger = attention.some((a) => a.tone === "danger");
  // The state of everything in one sentence, the worst first.
  const [mood, say] = broken.length
    ? ["down", t(broken.length === 1 ? "say.broken1" : "say.broken", { n: num(broken.length) })]
    : offline.length
      ? ["warn", t(offline.length === 1 ? "say.offline1" : "say.offline", { n: num(offline.length), name: offline[0].name })]
      : up.length
        ? ["up", t("say.flowing")]
        : ["off", t(tunnels.length ? "say.stopped" : "say.none")];

  return (
    <div className="page is-on dash">
      {/* What needs a hand comes first, above the numbers: an offline server must not wait below the map. */}
      {attention.length > 0 && (
        <section className={`att-top ${danger ? "danger" : "warn"}`} aria-labelledby="att-h">
          <h2 id="att-h">
            <Icon name="alert" size={18} />
            {t("att.title")}
          </h2>
          <ul className="att-list">
            {attention.map((a) => (
              <li key={a.key} className={a.tone}>
                <span className="att-icon" aria-hidden="true">
                  <Icon name={a.icon} size={16} />
                </span>
                <span className="att-text">{a.text}</span>
                {a.action && (
                  <button className="btn btn-ghost btn-xs" type="button" onClick={a.action[1]}>
                    {a.action[0]}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Nothing to watch yet: what to do comes before the map. */}
      {tunnels.length === 0 && (
        <section className="card start-card" aria-labelledby="start-h">
          <h2 id="start-h">{t("start.title")}</h2>
          <ol className="start">
            {(
              [
                ["servers", servers.length >= 2, true],
                ["tunnels", false, servers.length >= 2],
              ] as const
            ).map(([page, done, ready], i) => (
              <li key={page} className={done ? "done" : ""}>
                <span className="step-n">{done ? <Icon name="check" size={16} /> : num(i + 1)}</span>
                <span>
                  <b>{t(`start.${page}`)}</b>
                  <span className="small muted">{t(`start.${page}Text`)}</span>
                </span>
                {!done && ready && (
                  <button className="btn btn-primary btn-sm" type="button" onClick={() => navigate({ page })}>
                    {t(page === "servers" ? "srv.add" : "tun.new")}
                  </button>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}

      <section className="card flush scene" aria-labelledby="map-h">
        <header className="scene-head">
          <div className="scene-say">
            <h2 id="map-h">
              <i className={`dot ${mood}`} aria-hidden="true" />
              {say}
            </h2>
            <p>
              <span>{rich(t("say.servers", { n: num(online.length), all: num(servers.length) }))}</span>
              <span>{rich(t("say.tunnels", { n: num(up.length), all: num(tunnels.length) }))}</span>
            </p>
          </div>
          {tunnels.length > 0 && (
            <div className="scene-rate">
              <div>
                <span className="cap">{t("m.through")}</span>
                <span className="big" dir="ltr">
                  <Odo value={num(rate.value, rate.decimals)} />
                  <span className="unit">{rate.unit}</span>
                </span>
                <Sparkline values={throughput} />
              </div>
              <div>
                <span className="cap">{t("m.conns")}</span>
                <span className="big" dir="ltr">
                  <Odo value={num(conns)} />
                </span>
                <Sparkline values={connections} />
              </div>
            </div>
          )}
        </header>
        <div className="map-band" ref={band}>
          <canvas id="map" ref={canvas} role="img" aria-label={t("nav.map")} aria-describedby="map-alt" />
          {tip && (hoveredServer || hoveredTunnel) && (
            <div className="map-tip is-on" style={{ left: Math.max(8, Math.min(tip.x + 16, bandW - 250)), ...(tipUp ? { bottom: bandH - tip.y + 16 } : { top: tip.y + 16 }) }}>
              {hoveredServer && (
                <>
                  <b>
                    <i className={`dot ${hoveredServer.online ? "up" : "down"}`} /> {hoveredServer.name}
                  </b>
                  <div className="row">
                    <span>{t("srv.cpu")}</span>
                    <span className="num">{hoveredServer.health?.cpu_pct != null ? `${num(Math.round(hoveredServer.health.cpu_pct))}%` : "—"}</span>
                  </div>
                  <div className="row">
                    <span>{t("srv.ram")}</span>
                    <span className="num">{hoveredServer.health?.mem_total ? `${num(Math.round(((hoveredServer.health.mem_used ?? 0) * 100) / hoveredServer.health.mem_total))}%` : "—"}</span>
                  </div>
                  <div className="row">
                    <span>{t("tip.tunnels")}</span>
                    <span className="num">{num(hoveredServer.tunnels.length)}</span>
                  </div>
                </>
              )}
              {hoveredTunnel && (
                <>
                  <b>
                    <i className={`dot ${hoveredTunnel.state}`} /> {hoveredTunnel.name}
                  </b>
                  <div className="row">
                    <span className="mono">
                      {hoveredTunnel.entry?.server.name} → {hoveredTunnel.exit?.server.name}
                    </span>
                  </div>
                  <div className="row">
                    <span>{t("t.rate")}</span>
                    <span className="num" dir="ltr">
                      {hoveredTunnel.state === "up" ? `${num(rateParts(hoveredTunnel.rate).value, rateParts(hoveredTunnel.rate).decimals)} ${rateParts(hoveredTunnel.rate).unit}` : "—"}
                    </span>
                  </div>
                  <div className="row">
                    <span>{t("tun.conns")}</span>
                    <span className="num">{hoveredTunnel.state === "up" ? num(hoveredTunnel.connections) : "—"}</span>
                  </div>
                  {hoveredTunnel.rtt != null && (
                    <div className="row">
                      <span>{t("tun.rtt")}</span>
                      <span className="num" dir="ltr">
                        {num(hoveredTunnel.rtt, 0)} ms
                      </span>
                    </div>
                  )}
                  <div className="row">
                    <span>{t("t.transport")}</span>
                    <span className="mono">
                      {transportLabel(hoveredTunnel.transport, hoveredTunnel.via)} · {hoveredTunnel.profile}
                    </span>
                  </div>
                  {hoveredTunnel.error && hoveredTunnel.state !== "up" && <div className="tip-err">{hoveredTunnel.error}</div>}
                  <div className="tip-foot">{t(tip.touch ? "map.tapOpen" : "map.clickOpen")}</div>
                </>
              )}
            </div>
          )}
          <p className="sr-only" id="map-alt">
            {t("alt.prefix")} {servers.map((s) => s.name).join(", ")}; {tunnels.map((x) => `${x.title}: ${t(stateKey[x.state])}`).join(", ")}
          </p>
        </div>
      </section>

      <div className={`dash-grid ${tunnels.length ? "" : "is-one"}`}>
        {tunnels.length > 0 && (
        <Card
          title={t("t.title")}
          sub={t("t.sub", { up: num(up.length), all: num(tunnels.length) })}
          actions={
            <button className="btn btn-quiet btn-sm" type="button" onClick={() => navigate({ page: "tunnels" })}>
              {t("t.all")}
              <Icon name="chevron" size={16} />
            </button>
          }
          flush
        >
            <ul className="t-list">
              {tunnels.map((x) => {
                const r = rateParts(x.rate);
                return (
                  <li key={x.name}>
                    <button type="button" className={`t-row ${x.state}`} onClick={() => navigate({ page: "tunnels", tunnel: x.name })}>
                      <span className={`t-mark ${x.state}`} aria-hidden="true" />
                      <span className="t-main">
                        <span className={`t-name ${x.label ? "is-label" : ""}`} dir="auto">{x.title}</span>
                        <span className="t-route">
                          {x.paired ? (
                            <>
                              <span>{x.entry!.server.name}</span>
                              <Icon name="arrow" size={14} />
                              <span>{x.exit!.server.name}</span>
                            </>
                          ) : (
                            <span>
                              {(x.entry ?? x.exit)!.server.name} · {t("t.oneSide")}
                            </span>
                          )}
                        </span>
                      </span>
                      <span className="t-bar" aria-hidden="true">
                        <i style={{ width: `${x.state === "up" ? Math.max(2, (x.rate / maxRate) * 100) : 0}%` }} />
                      </span>
                      <span className={`t-rate num ${x.state}`} dir="ltr">
                        {x.state === "up" ? (
                          <>
                            {num(r.value, r.decimals)} <small>{r.unit}</small>
                          </>
                        ) : (
                          <span dir="auto">{t(stateKey[x.state])}</span>
                        )}
                      </span>
                      <Icon name="chevron" size={16} />
                    </button>
                  </li>
                );
              })}
            </ul>
        </Card>
        )}

        <div className="dash-side">
          <Card
            title={t("m.load")}
            actions={
              <button className="btn btn-quiet btn-sm" type="button" onClick={() => navigate({ page: "servers" })}>
                {t("t.all")}
                <Icon name="chevron" size={16} />
              </button>
            }
          >
            <ul className="mini-srv">
              {servers.map((s) => {
                const cpu = s.health?.cpu_pct ?? null;
                return (
                  <li key={s.id}>
                    <i className={`dot ${s.online ? "up" : "down"}`} aria-hidden="true" />
                    <span className="nm">{s.name}</span>
                    <span className={`mini-bar ${cpu != null && cpu > 85 ? "hot" : ""}`} aria-hidden="true">
                      <i style={{ width: `${s.online && cpu != null ? Math.max(2, Math.min(100, cpu)) : 0}%` }} />
                    </span>
                    <span className="num small">{s.online && cpu != null ? `${num(Math.round(cpu))}%` : t("srv.offline")}</span>
                  </li>
                );
              })}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- servers

function Well({ level = 0.6, online = true }: { level?: number; online?: boolean }) {
  const y = 40 - 14 * level;
  return (
    <svg className="srv-well" viewBox="0 0 44 44" aria-hidden="true">
      <path d="M4 16h36" stroke="var(--ochre)" strokeWidth="2" strokeLinecap="round" />
      <path d="M12 16a10 7 0 0 1 20 0Z" fill="var(--ochre)" />
      <rect x="18" y="16" width="8" height="25" rx="2" fill="var(--bed)" />
      <rect x="18" y={y} width="8" height={41 - y} rx="2" fill={online ? "var(--water)" : "var(--text-3)"} />
    </svg>
  );
}

function Meter({ label, pct }: { label: string; pct: number | null }) {
  const { num } = useApp();
  const v = pct == null ? 0 : Math.max(0, Math.min(100, pct));
  return (
    <div className={`meter ${v > 85 ? "hot" : ""}`}>
      <div className="top">
        <span>{label}</span>
        <b>{pct == null ? "—" : `${num(Math.round(v))}%`}</b>
      </div>
      <div className="bar">
        <i style={{ width: `${v}%` }} />
      </div>
    </div>
  );
}

/**
 * How a new server joins: its agent dials the panel over the internet (the panel's public address) or over a
 * private GRE link the panel sets up for it, or the panel dials the agent (reverse).
 */
type JoinWay = "internet" | "gre" | "vxlan" | "reverse";

const WAY_ICON: Record<JoinWay, string> = { internet: "map", gre: "networks", vxlan: "networks", reverse: "back" };

/** The port a reverse agent listens on, until another is typed. */
const REVERSE_PORT = "29001";

function AddServer({ servers, agentsOn, onClose }: { servers: ServerInfo[]; agentsOn: boolean; onClose: () => void }) {
  const { t, lang, digitsOf, toast } = useApp();
  const [way, setWay] = useState<JoinWay>("internet");
  // The usual way is chosen already; the others are shown when they are asked for.
  const [ways, setWays] = useState(false);
  const [name, setName] = useState("");
  const [host, setHost] = useState(location.hostname.replace(/^\[|\]$/g, ""));
  const [transport, setTransport] = useState<LinkTransport>("auto");
  // An agents port of its own (empty: the panel's).
  const [ownPort, setOwnPort] = useState("");
  // Over GRE: the new server's public IPv4 address, and the network its link takes its addresses from.
  const [ip, setIp] = useState("");
  const { networks } = useNetworks();
  const [netId, setNetId] = useState("");
  const [gre, setGre] = useState<GreJoin | null>(null);
  // Reverse: where the panel reaches the new server, and the port its agent listens on.
  const [rhost, setRhost] = useState("");
  const [rport, setRport] = useState(REVERSE_PORT);
  const [rev, setRev] = useState<{ addr: string; port: number } | null>(null);
  // Reverse across a GRE link the panel makes: the new server's public IPv4 and network are the ones above.
  const [revGre, setRevGre] = useState(false);
  const [revKind, setRevKind] = useState<LinkKind>("gre");
  // Over a private link the panel makes (GRE or VXLAN), and its kind.
  const overLink = way === "gre" || way === "vxlan";
  const linkKind: LinkKind = way === "vxlan" ? "vxlan" : "gre";
  const [busy, setBusy] = useState(false);
  const [own, setOwn] = useState<PanelAddresses | null>(null);
  const [code, setCode] = useState("");
  const [left, setLeft] = useState(0);
  const [error, setError] = useState("");
  const known = useRef<Set<string>>(new Set());
  const joined = servers.find((s) => code && !known.current.has(s.id) && s.online);
  const names = new Map(servers.map((s) => [s.id, s.name]));

  // The panel's own public addresses (IPv4 and IPv6), to pick from.
  useEffect(() => {
    let alive = true;
    api
      .panelAddresses()
      .then((a) => alive && setOwn(a))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (left <= 0 || joined) return;
    const id = setInterval(() => setLeft((v) => Math.max(0, v - 1)), 1000);
    return () => clearInterval(id);
  }, [left > 0, !!joined]); // eslint-disable-line react-hooks/exhaustive-deps

  const make = async () => {
    setError("");
    setBusy(true);
    try {
      known.current = new Set(servers.map((s) => s.id));
      if (overLink) {
        const made = await api.joinGre(name.trim() || undefined, ip.trim(), networkOfKind(networks, netId, linkKind), "auto", linkKind, ownPort ? +ownPort : undefined);
        setGre(made);
        setCode(made.code);
        setLeft(made.valid_for);
      } else if (way === "reverse" && revGre) {
        const made = await api.joinReverse(name.trim() || undefined, "", +rport, transport, { ip: ip.trim(), network: networkOfKind(networks, netId, revKind), kind: revKind });
        setGre(made as GreJoin);
        setRev({ addr: hostPort(made.server_addr ?? "", rport.trim()), port: +rport });
        setCode(made.code);
        setLeft(made.valid_for);
      } else if (way === "reverse") {
        const made = await api.joinReverse(name.trim() || undefined, rhost.trim(), +rport, transport);
        setRev({ addr: hostPort(rhost.trim().replace(/^\[|\]$/g, ""), rport.trim()), port: +rport });
        setCode(made.code);
        setLeft(made.valid_for);
      } else {
        const made = await api.joinCode(name.trim() || undefined, host.trim(), transport, ownPort ? +ownPort : undefined);
        setCode(made.code);
        setLeft(made.valid_for);
      }
    } catch (e) {
      if (overLink) setError(e instanceof ApiError ? (agentPortError(t, e.code, names) ?? greJoinError(t, e.code, names)) : String(e));
      else if (way === "reverse" && revGre && !portOk) setError(t("add.rev.err.input"));
      else if (way === "reverse" && revGre) setError(e instanceof ApiError ? greJoinError(t, e.code, names) : String(e));
      else if (way === "reverse") setError(e instanceof ApiError && e.code !== "bad_input" ? greJoinError(t, e.code, names) : t("add.rev.err.input"));
      else if (e instanceof ApiError && agentPortError(t, e.code, names)) setError(agentPortError(t, e.code, names) ?? "");
      else setError(e instanceof ApiError && e.code === "agents_off" ? t("add.off") : t("add.bad"));
    } finally {
      setBusy(false);
    }
  };

  const mmss = `${String(Math.floor(left / 60)).padStart(2, "0")}:${String(left % 60).padStart(2, "0")}`;
  const mainPort = own?.agent_port ?? null;
  const port = way === "internet" || overLink ? agentPortOf(ownPort, mainPort) : mainPort;
  const here = location.hostname.replace(/^\[|\]$/g, "");
  const choices: [string, string][] = [
    ...(own?.v4 ? [[t("add.addr.v4"), own.v4] as [string, string]] : []),
    ...(own?.v6 ? [[t("add.addr.v6"), own.v6] as [string, string]] : []),
    ...(here && here !== own?.v4 && here !== own?.v6 ? [[t("add.addr.here"), here] as [string, string]] : []),
    ...(own?.gre ?? []).map((g) => [t("add.addr.gre", { kind: kindLabel(g.kind), network: g.network, server: servers.find((s) => s.id === g.server)?.name ?? g.server }), g.addr] as [string, string]),
  ];
  const greHost = (own?.gre ?? []).some((g) => g.addr === host.trim());
  const portText = (x: LinkTransport) => (port == null ? "?" : String(x === "wss" || x === "quic" ? port + 1 : port));
  const openList = port == null ? "" : linkPorts(port, transport);
  // The panel server's public address, the panel's end of the GRE link (unknown: it has to be set first);
  // its IPv6 one for a link over IPv6.
  const panelPublic = panelEnd(own, ip);
  const ipOk = linkIpOk(ip);
  const portOk = /^\d+$/.test(rport) && +rport > 0 && +rport < 65535;
  const ready =
    overLink ? ipOk && panelPublic !== null && agentPortOk(ownPort) : way === "reverse" ? (revGre ? ipOk && panelPublic !== null && portOk : reverseOk(rhost, rport)) : !!host.trim() && agentPortOk(ownPort);
  // The panel needs no agents port of its own when it is the one that connects.
  const blocked = !agentsOn && way !== "reverse";
  const transportField = (help: string) => (
    <div className="field">
      <span className="label">{t("add.transport")}</span>
      <Seg
        value={transport}
        options={(["auto", "tcpmux", "kcp", "wss", "quic"] as LinkTransport[]).map((x) => [x, t(`add.x.${x}`)] as [LinkTransport, string])}
        onChange={setTransport}
        label={t("add.transport")}
      />
      <span className="help">{help}</span>
      {transport !== "auto" && <span className="help">{t(transport === "quic" ? "add.newAgentQuic" : "add.newAgent")}</span>}
    </div>
  );
  const linkNote = pairOf(t("add.transport"), t(`add.x.${transport}`));
  const stage = joined ? 2 : code ? 1 : 0;
  return (
    <Dialog
      title={t("add.title")}
      onClose={onClose}
      footer={
        joined ? (
          <button
            className="btn btn-primary btn-sm"
            type="button"
            onClick={() => {
              toast(t("add.connected", { name: joined.name }));
              onClose();
            }}
          >
            {t("add.done")}
          </button>
        ) : (
          <>
            <button className="btn btn-ghost btn-sm" type="button" onClick={onClose}>
              {code ? t("close") : t("cancel")}
            </button>
            {code && left <= 0 && way === "internet" && (
              <button className="btn btn-primary btn-sm" type="button" onClick={() => setCode("")}>
                {t("add.again")}
              </button>
            )}
            {!code && (
              <button className="btn btn-primary btn-sm" type="button" disabled={!ready || blocked || busy} onClick={() => void make()}>
                {busy ? t("add.making") : t("add.make")}
              </button>
            )}
          </>
        )
      }
    >
      <ol className="steps" aria-label={t("wz.steps")}>
        {["add.s1", "add.s2", "add.s3"].map((k, i) => (
          <li key={k} className={i < stage || joined ? "done" : i === stage ? "now" : ""} aria-current={i === stage ? "step" : undefined}>
            <span className="step-btn">
              <span className="step-n">{i < stage || joined ? <Icon name="check" size={16} /> : digitsOf(String(i + 1))}</span>
              <span className="step-name">{t(k)}</span>
            </span>
          </li>
        ))}
      </ol>
      {blocked && <p className="err small">{t("add.off")}</p>}
      {!code && (
        <>
          <div className="field">
            <span className="label">{t("add.way")}</span>
            {!ways ? (
              <div className="given">
                <Icon name={WAY_ICON[way]} size={18} />
                <div>
                  <b>{t(`add.way.${way}`)}</b>
                  <span className="label">{t(`add.way.${way}.d`)}</span>
                </div>
                <button className="btn btn-ghost btn-sm" type="button" onClick={() => setWays(true)} aria-label={`${t("wz.change")}: ${t("add.way")}`}>
                  {t("wz.change")}
                </button>
              </div>
            ) : (
              <div className="join-ways" role="group" aria-label={t("add.way")}>
                {(["internet", "gre", "vxlan", "reverse"] as JoinWay[]).map((w) => (
                  <button
                    key={w}
                    type="button"
                    className="join-way"
                    aria-pressed={way === w}
                    onClick={() => {
                      setWay(w);
                      setError("");
                    }}
                  >
                    <Icon name={WAY_ICON[w]} size={18} />
                    <b>{t(`add.way.${w}`)}</b>
                    <span>{t(`add.way.${w}.d`)}</span>
                    {w === "internet" && <span className="badge">{t("add.way.usual")}</span>}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="field">
            <label htmlFor="add-name">{t("add.name")}</label>
            <input className="text mono" id="add-name" dir="ltr" placeholder="istanbul-1" value={name} onChange={(e) => setName(e.target.value)} />
            <span className="help">{t(overLink ? "add.gre.nameHelp" : "add.nameHelp")}</span>
          </div>
          {way === "internet" && (
            <>
              <div className="field">
                <label htmlFor="add-host">{t("add.host")}</label>
                {choices.length > 1 && (
                  <div className="addr-picks" role="group" aria-label={t("add.host")}>
                    {choices.map(([label, value]) => (
                      <button key={value} type="button" className="addr-pick" aria-pressed={host === value} onClick={() => setHost(value)}>
                        <span>{label}</span>
                        <code dir="ltr">{value}</code>
                      </button>
                    ))}
                  </div>
                )}
                <input className="text mono" id="add-host" dir="ltr" value={host} onChange={(e) => setHost(e.target.value)} />
                <span className="help">{t("add.addrHelp")}</span>
                {greHost && <span className="help">{t("add.greHelp")}</span>}
                {openList && (
                  <span className="help">
                    {t("add.ports", { list: "" })}
                    <code dir="ltr">{openList}</code>
                  </span>
                )}
                {error && (
                  <span className="err" role="alert">
                    {error}
                  </span>
                )}
              </div>
              <More title={t("more.title")} note={noteOf([linkNote, ownPort && pairOf(t("add.portShort"), ownPort)], [])} show={!agentPortOk(ownPort)}>
                {transportField(t(`add.x.${transport}.d`, { p: portText(transport) }))}
                <AgentPortField id="add-port" value={ownPort} onChange={setOwnPort} main={mainPort} />
              </More>
            </>
          )}
          {way === "reverse" && (
            <>
              <div className="field">
                <label className="check">
                  <input
                    type="checkbox"
                    checked={revGre}
                    onChange={(e) => {
                      setRevGre(e.target.checked);
                      setError("");
                    }}
                  />{" "}
                  {t("add.rev.gre")}
                </label>
                <span className="help">{t("add.rev.gre.d")}</span>
              </div>
              {revGre && (
                <NewGreLinkFields
                  id="add-rip"
                  ip={ip}
                  onIp={setIp}
                  ipLabel={t("add.gre.ip")}
                  error={error}
                  networks={networks}
                  netId={netId}
                  onNet={setNetId}
                  panelPublic={panelPublic}
                  kind={revKind}
                  onKind={setRevKind}
                />
              )}
              <div className="grid-2">
                {!revGre && (
                  <div className="field">
                    <label htmlFor="add-rhost">{t("add.rev.host")}</label>
                    <input className="text mono" id="add-rhost" dir="ltr" placeholder="198.51.100.7" value={rhost} onChange={(e) => setRhost(e.target.value.trim())} />
                    <span className="help">{t("add.rev.hostHelp")}</span>
                  </div>
                )}
                <div className="field">
                  <label htmlFor="add-rport">{t("add.rev.port")}</label>
                  <input className="text mono" id="add-rport" dir="ltr" inputMode="numeric" value={rport} onChange={(e) => setRport(e.target.value.trim())} />
                  <span className="help">{t("add.rev.portHelp")}</span>
                </div>
              </div>
              {!revGre && (
                <span className="err" role="alert">
                  {error}
                </span>
              )}
              {portOk && (
                <p className="help">
                  {t(revGre ? "add.rev.gre.ports" : "add.rev.ports")} <code dir="ltr">{linkPorts(+rport, transport)}</code>
                </p>
              )}
              <More title={t("more.title")} note={linkNote}>
                {transportField(
                  transport === "auto"
                    ? t("add.rev.auto")
                    : t(`add.x.${transport}.d`, { p: String(/^\d+$/.test(rport) ? (transport === "wss" || transport === "quic" ? +rport + 1 : +rport) : "?") }),
                )}
              </More>
              <More title={t("add.what")}>
                <ol className="gre-steps">
                  <li>{t(revGre ? "add.rev.gre.step1" : "add.rev.step1", { kind: kindLabel(revKind) })}</li>
                  <li>{t(revGre ? "add.rev.gre.step2" : "add.rev.step2")}</li>
                  <li>{t(revGre ? "add.rev.gre.step3" : "add.rev.step3")}</li>
                </ol>
              </More>
            </>
          )}
          {overLink && (
            <>
              <NewGreLinkFields id="add-ip" ip={ip} onIp={setIp} ipLabel={t("add.gre.ip")} error={error} networks={networks} netId={netId} onNet={setNetId} panelPublic={panelPublic} kind={linkKind} />
              <More title={t("more.title")} note={noteOf([ownPort && pairOf(t("add.portShort"), ownPort)], [t("add.portShort")])} show={!agentPortOk(ownPort)}>
                <AgentPortField id="add-port" value={ownPort} onChange={setOwnPort} main={mainPort} />
              </More>
              <More title={t("add.what")}>
                <ol className="gre-steps">
                  <li>{t("add.gre.step1", { kind: kindLabel(linkKind) })}</li>
                  <li>{t("add.gre.step2")}</li>
                  <li>{t(linkKind === "vxlan" ? "add.vx.step3" : "add.gre.step3")}</li>
                </ol>
              </More>
            </>
          )}
        </>
      )}
      {code && (
        <>
          {rev && (
            <div className="gre-made">
              <span className="badge">{t("srv.revChip", { addr: `\u2066${rev.addr}\u2069` })}</span>
              <span className="help">{t("add.rev.made", { addr: `\u2066${rev.addr}\u2069` })}</span>
              <span className="help">
                {t("add.rev.ports")} <code dir="ltr">{linkPorts(rev.port, transport)}</code>
              </span>
            </div>
          )}
          {gre && (
            <div className="gre-made">
              <span className="badge">{t("srv.greChip", { kind: kindLabel(gre.kind), network: gre.network })}</span>
              {/* The addresses are isolated left to right, so a Persian sentence around them keeps its order. */}
              <span className="small">{t("add.gre.link", { panel: `⁦${gre.panel_addr}⁩`, server: `⁦${gre.server_addr}⁩`, name: `⁨${gre.name}⁩` })}</span>
              <span className="help">{t(rev ? "add.rev.gre.made" : "add.gre.made")}</span>
            </div>
          )}
          <div className="field">
            <span className="label">{t("add.run")}</span>
            <CodeBlock text={`bash <(curl -fsSL https://raw.githubusercontent.com/Erfan-XRay/Kariz/main/scripts/kariz.sh) --agent ${code}`} />
            <span className="help">{t(gre && rev ? "add.rev.gre.runHelp" : gre ? "add.gre.runHelp" : rev ? "add.rev.runHelp" : "add.runHelp", { kind: kindLabel(gre?.kind) })}</span>
            {(!gre || rev) && transport !== "auto" && <span className="help">{t("add.via", { t: t(`add.x.${transport}`) })}</span>}
          </div>
          <More title={t("add.other")}>
            <div className="field">
              <span className="label">{t("add.runInstalled")}</span>
              <CodeBlock text={`kariz-manager --agent ${code}`} />
              <span className="help">
                {t("add.offline")}{" "}
                <a href={`https://erfan-xray.github.io/Kariz/${lang === "fa" ? "fa/" : ""}docs/offline/`} target="_blank" rel="noopener noreferrer">
                  {t("add.offlineLink")}
                </a>
              </span>
            </div>
          </More>
          <div className={`waiting ${joined ? "done" : ""}`}>
            {!joined && left > 0 && (
              <svg className="qloader" viewBox="0 0 180 90" aria-hidden="true">
                <path className="bed" d="M30 58 L158 76" />
                <path className="flow" pathLength={1} d="M30 58 L158 76" />
                <path className="shaft" d="M38 26 V58 M84 26 V64 M130 26 V70" />
                <path className="ground" d="M8 26 H172" />
                <path className="mound" d="M30 26 a8 6 0 0 1 16 0Z M76 26 a8 6 0 0 1 16 0Z M122 26 a8 6 0 0 1 16 0Z" />
                <circle className="drop" cx="38" cy="26" r="4" />
                <path className="out" d="M164 68 L178 77 L164 86 Z" />
              </svg>
            )}
            {joined && (
              <span className="ok-mark" aria-hidden="true">
                <Icon name="check" size={20} />
              </span>
            )}
            <span>
              {joined ? t("add.connected", { name: joined.name }) : left > 0 ? t("add.waiting") : t("add.expired")}
              {!joined && left > 0 && <span className="countdown">{t("add.valid", { m: digitsOf(mmss) })}</span>}
            </span>
          </div>
          {(gre || rev) && !joined && <p className="muted small">{t("add.gre.later")}</p>}
        </>
      )}
    </Dialog>
  );
}

type ServerView = "cards" | "rows";
const VIEW_KEY = "kariz.servers.view";

function savedView(): ServerView {
  try {
    return localStorage.getItem(VIEW_KEY) === "rows" ? "rows" : "cards";
  } catch {
    return "cards";
  }
}

export function ServersPage({ servers, loaded, agentsOn, onChanged }: { servers: ServerInfo[]; loaded: boolean; agentsOn: boolean; onChanged: () => void }) {
  const { t, num, toast, digitsOf } = useApp();
  const ago = useAgo();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<ServerInfo | null>(null);
  const [fixing, setFixing] = useState<string | null>(null);
  const [auto, setAuto] = useState<string | null>(null);
  const [usageOf, setUsageOf] = useState<ServerInfo | null>(null);
  // The order being arranged, while the page is in its Arrange mode.
  const [order, setOrder] = useState<string[] | null>(null);
  const [saving, setSaving] = useState(false);
  // A saved order is shown until the next reading of the servers has it too.
  const [saved, setSaved] = useState<string[] | null>(null);
  const byId = new Map(servers.map((s) => [s.id, s]));
  const shown = saved ? arranged(saved, servers).map((id) => byId.get(id)!) : servers;
  useEffect(() => {
    if (saved && arranged(saved, servers).join() === servers.map((s) => s.id).join()) setSaved(null);
  }, [servers, saved]);
  const online = servers.filter((s) => s.online).length;
  const saveOrder = async () => {
    if (!order) return;
    const ids = arranged(order, servers);
    if (ids.join() === servers.map((s) => s.id).join()) {
      setOrder(null);
      return;
    }
    setSaving(true);
    try {
      await api.orderServers(ids);
      toast(t("arr.saved"), "ok");
      setSaved(ids);
      setOrder(null);
    } catch {
      toast(t("arr.failed"), "err");
    }
    setSaving(false);
    onChanged();
  };
  // Cards, or one row each (remembered in this browser).
  const [view, setView] = useState<ServerView>(savedView);
  const pickView = (v: ServerView) => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      // storage blocked: the choice lasts until the page is reloaded
    }
  };
  // Added, and its agent has never connected (one added over GRE waits here until its command is run).
  const waiting = (s: ServerInfo) => !s.local && !s.online && !s.last_seen;
  /** What can be done with a server, besides what its card or row already offers. */
  const actions = (s: ServerInfo) => [
    { label: t("us.open"), icon: "gauge", run: () => setUsageOf(s) },
    { label: t("srv.auto"), icon: "clock", run: () => setAuto(s.id) },
    ...(!s.local && s.online ? [{ label: t("srv.edit"), icon: "edit", run: () => setFixing(s.id) }] : []),
    ...(!s.local ? [{ label: t("srv.remove"), icon: "trash", danger: true, run: () => setRemoving(s) }] : []),
  ];
  const uptime = (secs: number) => {
    const d = Math.floor(secs / 86400);
    const h = Math.floor((secs % 86400) / 3600);
    return digitsOf(d > 0 ? t("srv.days", { d, h }) : t("srv.hours", { h: Math.max(0, h), m: Math.floor((secs % 3600) / 60) }));
  };
  return (
    <div className="page is-on">
      <div className="page-band">
        <div className="summary">
          <div>
            <b>{num(online)}</b>
            <span>{t("srv.onlineOf", { all: num(servers.length) })}</span>
          </div>
        </div>
        <div className="grow" />
        {order ? (
          <>
            <button className="btn btn-ghost btn-sm" type="button" onClick={() => setOrder(null)} disabled={saving}>
              {t("cancel")}
            </button>
            <button className="btn btn-primary btn-sm" type="button" onClick={saveOrder} disabled={saving}>
              <Icon name="check" size={18} />
              {t("arr.done")}
            </button>
          </>
        ) : (
          <>
            <div className="view-pick" role="group" aria-label={t("srv.view")}>
              {(["cards", "rows"] as ServerView[]).map((v) => (
                <button key={v} type="button" aria-pressed={view === v} title={t(`srv.view.${v}`)} onClick={() => pickView(v)}>
                  <Icon name={v} size={18} />
                  <span className="sr-only">{t(`srv.view.${v}`)}</span>
                </button>
              ))}
            </div>
            {loaded && servers.length > 1 && (
              <button className="btn btn-ghost btn-sm" type="button" onClick={() => setOrder(servers.map((s) => s.id))}>
                <Icon name="arrange" size={18} />
                <span className="btn-word">{t("arr.start")}</span>
              </button>
            )}
            <button className="btn btn-primary btn-sm" type="button" onClick={() => setAdding(true)}>
              <Icon name="plus" size={18} />
              {t("srv.add")}
            </button>
          </>
        )}
      </div>
      {order && loaded ? (
        <ArrangeServers servers={servers} order={order} onOrder={setOrder} />
      ) : !loaded ? (
        <div className="srv-list">
          {[0, 1, 2].map((i) => (
            <div className="card" key={i}>
              <Skeleton rows={3} height={28} />
            </div>
          ))}
        </div>
      ) : view === "rows" ? (
        <div className="card flush">
          <div className="tunnels-wrap">
            <table className="srv-rows">
              <thead>
                <tr>
                  <th>{t("srv.col.server")}</th>
                  <th>{t("t.state")}</th>
                  <th className="hide-sm">{t("srv.cpu")}</th>
                  <th className="hide-sm">{t("srv.ram")}</th>
                  <th className="hide-sm hide-md">{t("srv.net")}</th>
                  <th className="hide-md">{t("srv.uptime")}</th>
                  <th className="hide-sm">{t("srv.col.tunnels")}</th>
                  <th className="hide-md">{t("srv.ip4")}</th>
                  <th>
                    <span className="sr-only">{t("more")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((s) => {
                  const h = s.health;
                  const mem = h?.mem_total ? ((h.mem_used ?? 0) * 100) / h.mem_total : null;
                  const rx = h?.rx_bps != null ? bytesPerSec(h.rx_bps) : null;
                  const tx = h?.tx_bps != null ? bytesPerSec(h.tx_bps) : null;
                  const pct = (v: number | null | undefined) => (s.online && v != null ? `${num(Math.round(v))}%` : "—");
                  return (
                    <tr key={s.id} className={s.online ? "" : "is-off"}>
                      <td>
                        <div className="sr-id">
                          <span className="sr-name">
                            {s.name}
                            {s.local && <span className="badge">{t("srv.panelBadge")}</span>}
                          </span>
                          <span className="sr-sub">{s.version ? `${t("srv.version", { v: `⁦${s.version}⁩` })} · ⁦${s.arch}⁩` : t("srv.notYet")}</span>
                        </div>
                      </td>
                      <td>
                        <StatePill
                          state={s.online ? "up" : "down"}
                          label={s.online ? t("srv.online") : waiting(s) ? t("srv.waiting") : `${t("srv.offline")}${s.seen_secs != null ? ` · ${ago(s.seen_secs)}` : ""}`}
                        />
                      </td>
                      <td className="num hide-sm">
                        <span className={`sr-pct ${s.online && (h?.cpu_pct ?? 0) >= 85 ? "hot" : ""}`}>{pct(h?.cpu_pct)}</span>
                      </td>
                      <td className="num hide-sm">
                        <span className={`sr-pct ${s.online && (mem ?? 0) >= 90 ? "hot" : ""}`}>{pct(mem)}</span>
                      </td>
                      <td className="num hide-sm hide-md" dir="ltr">
                        {s.online && rx && tx ? (
                          <span className="sr-net">
                            <span className="down-c">↓ {num(rx.value, rx.decimals)}</span> <span className="up-c">↑ {num(tx.value, tx.decimals)}</span> <small>{rx.unit}</small>
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="hide-md">{s.online && h?.uptime_secs != null ? uptime(h.uptime_secs) : "—"}</td>
                      <td className="num hide-sm">{num(s.tunnels.length)}</td>
                      <td className="hide-md" dir="ltr">
                        {s.ip4 || s.ip6 ? <CopyValue what={s.ip4 ? t("srv.ip4") : t("srv.ip6")} value={(s.ip4 ?? s.ip6)!} /> : "—"}
                      </td>
                      <td>
                        <div className="sr-acts">
                          {!s.online && !s.local && (
                            <button className="btn btn-primary btn-sm" type="button" onClick={() => setFixing(s.id)}>
                              <Icon name="restart" size={16} />
                              <span className="sr-fix">{t(waiting(s) ? "srv.newCode" : "srv.reconnect")}</span>
                            </button>
                          )}
                          <Menu label={t("srv.actions", { name: s.name })} items={actions(s)} />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <ul className="srv-list">
          {shown.map((s) => {
            const h = s.health;
            const mem = h?.mem_total ? ((h.mem_used ?? 0) * 100) / h.mem_total : null;
            const rx = h?.rx_bps != null ? bytesPerSec(h.rx_bps) : null;
            const tx = h?.tx_bps != null ? bytesPerSec(h.tx_bps) : null;
            return (
              <li className={`srv card ${s.online ? "" : "is-off"}`} key={s.id}>
                <header className="srv-head">
                  <Well level={h?.cpu_pct != null ? Math.min(1, h.cpu_pct / 100 + 0.3) : 0.5} online={s.online} />
                  <div className="srv-id">
                    <div className="srv-name">
                      {s.name}
                      {s.local && <span className="badge">{t("srv.panelBadge")}</span>}
                    </div>
                    <div className="srv-sub">
                      {s.version ? t("srv.version", { v: `⁦${s.version}⁩` }) : t("srv.notYet")}
                      {s.version && <span className="srv-arch">{` · ⁦${s.arch}⁩`}</span>}
                    </div>
                  </div>
                  <StatePill
                    state={s.online ? "up" : "down"}
                    label={s.online ? t("srv.online") : waiting(s) ? t("srv.waiting") : `${t("srv.offline")}${s.seen_secs != null ? ` · ${ago(s.seen_secs)}` : ""}`}
                  />
                  <Menu label={t("srv.actions", { name: s.name })} items={actions(s).slice(1)} />
                </header>
                {!s.online && !s.local && (
                  <div className="srv-alert" role="status">
                    <p>
                      {waiting(s)
                        ? s.reverse
                          ? t("srv.alertWaitRev", { addr: `\u2066${hostPort(s.reverse.host, s.reverse.port)}\u2069` })
                          : t(s.gre ? "srv.alertWaitGre" : "srv.alertWait")
                        : s.last_error?.kind === "wrong_key"
                          ? t("srv.alertKey")
                          : t("srv.alertOff")}
                    </p>
                    <button className="btn btn-primary btn-sm" type="button" onClick={() => setFixing(s.id)}>
                      <Icon name="restart" size={16} />
                      {t(waiting(s) ? "srv.newCode" : "srv.reconnect")}
                    </button>
                  </div>
                )}
                {/* An offline server has no numbers to show: its card says when it was last seen and how to bring it back. */}
                {s.online && (
                  <>
                    <div className="srv-meters">
                      <Meter label={t("srv.cpu")} pct={h?.cpu_pct ?? null} />
                      <Meter label={t("srv.ram")} pct={mem} />
                    </div>
                    <dl className="srv-facts">
                      <div>
                        <dt>
                          {t("srv.net")}
                          {rx ? ` · ${rx.unit}` : ""}
                        </dt>
                        <dd className="num" dir="ltr">
                          {rx && tx ? (
                            <>
                              <span className="down-c">↓ {num(rx.value, rx.decimals)}</span> <span className="up-c">↑ {num(tx.value, tx.decimals)}</span>
                            </>
                          ) : (
                            "—"
                          )}
                        </dd>
                      </div>
                      <div>
                        <dt>{t("srv.uptime")}</dt>
                        <dd>{h?.uptime_secs != null ? uptime(h.uptime_secs) : "—"}</dd>
                      </div>
                      <div>
                        <dt>{t("srv.linkLabel")}</dt>
                        <dd className="mono">{s.local ? t("srv.localLink") : s.link ?? "—"}</dd>
                      </div>
                    </dl>
                  </>
                )}
                <ServerUsageLine id={s.id} />
                {(s.reverse || s.gre || (s.agent_port && !s.reverse)) && (
                  <div className="srv-ips">
                    {s.reverse && (
                      <span className="badge muted" title={t("srv.viaRev", { addr: hostPort(s.reverse.host, s.reverse.port) })}>
                        {t("srv.revChip", { addr: `\u2066${hostPort(s.reverse.host, s.reverse.port)}\u2069` })}
                      </span>
                    )}
                    {s.gre && (
                      <span className="badge muted" title={t("srv.viaGre", { network: s.gre.network })}>
                        {t("srv.greChip", { kind: kindLabel(s.gre.kind), network: s.gre.network })}
                      </span>
                    )}
                    {s.agent_port && !s.reverse && (
                      <span className="badge muted" title={t("srv.portTitle", { port: s.agent_port })}>
                        {t("srv.portChip", { port: s.agent_port })}
                      </span>
                    )}
                  </div>
                )}
                {(s.ip4 || s.ip6 || s.addr) && (
                  <div className="srv-ips" dir="ltr">
                    {s.ip4 && <CopyValue what={t("srv.ip4")} label={t("srv.ip4")} value={s.ip4} />}
                    {s.ip6 && <CopyValue what={t("srv.ip6")} label={t("srv.ip6")} value={s.ip6} />}
                    {s.addr && s.addr !== s.ip4 && s.addr !== s.ip6 && <CopyValue what={t("srv.address")} value={s.addr} />}
                  </div>
                )}
                <footer className="srv-foot">
                  <span className="small muted">{t(s.tunnels.length === 1 ? "srv.tn1" : "srv.tn", { n: num(s.tunnels.length) })}</span>
                  <span className="grow" />
                  <button className="btn btn-ghost btn-sm" type="button" onClick={() => setUsageOf(s)}>
                    <Icon name="gauge" size={16} />
                    {t("us.open")}
                  </button>
                </footer>
              </li>
            );
          })}
          <li className="srv-add">
            <button type="button" onClick={() => setAdding(true)}>
              <span className="empty-icon" aria-hidden="true">
                <Icon name="plus" size={24} />
              </span>
              <b>{t("srv.add")}</b>
              <span>{t("srv.addHint")}</span>
            </button>
          </li>
        </ul>
      )}
      {adding && <AddServer servers={servers} agentsOn={agentsOn} onClose={() => setAdding(false)} />}
      {fixing && servers.find((s) => s.id === fixing) && (
        <ServerFixDialog server={servers.find((s) => s.id === fixing)!} servers={servers} agentsOn={agentsOn} onChanged={onChanged} onClose={() => setFixing(null)} />
      )}
      {usageOf && <ServerUsageDialog id={usageOf.id} name={usageOf.name} onClose={() => setUsageOf(null)} />}
      {auto && servers.find((s) => s.id === auto) && (
        <AutoRestartDialog server={auto} name={servers.find((s) => s.id === auto)!.name} offline={!servers.find((s) => s.id === auto)!.online} onClose={() => setAuto(null)} />
      )}
      {removing && (
        <Dialog
          title={t("srv.removeTitle", { name: removing.name })}
          onClose={() => setRemoving(null)}
          footer={
            <>
              <button className="btn btn-ghost btn-sm" type="button" onClick={() => setRemoving(null)}>
                {t("cancel")}
              </button>
              <button
                className="btn btn-danger solid btn-sm"
                type="button"
                onClick={async () => {
                  const gone = removing;
                  setRemoving(null);
                  try {
                    const r = await api.removeServer(gone.id);
                    toast(t(r.net_left ? "srv.removedNetLeft" : "srv.removed", { name: gone.name }), r.net_left ? "info" : "ok");
                  } catch {
                    toast(t("bak.failed"), "err");
                  }
                  onChanged();
                }}
              >
                {t("srv.remove")}
              </button>
            </>
          }
        >
          <p className="small" style={{ margin: 0 }}>
            {t("srv.removeText")}
          </p>
        </Dialog>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- settings

function strength(pw: string): number {
  let s = 0;
  if (pw.length >= 10) s++;
  if (pw.length >= 14) s++;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) s++;
  if (/\d/.test(pw) && /[^\w]/.test(pw)) s++;
  return s;
}

function PasswordDialog({ hasPassword, onClose, onSaved }: { hasPassword: boolean; onClose: () => void; onSaved: () => void }) {
  const { t } = useApp();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const s = strength(next);
  const mismatch = again !== "" && again !== next;
  const ok = next.length >= 10 && next === again && (!hasPassword || current !== "");

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      await api.changePassword(hasPassword ? current : undefined, next);
      onSaved();
    } catch (e) {
      setBusy(false);
      if (e instanceof ApiError && e.code === "wrong") setError(t("set.pwWrong"));
      else if (e instanceof ApiError && e.code === "too_short") setError(t("set.pwShort"));
      else if (e instanceof ApiError && e.code === "locked") setError(t("login.locked", { m: Math.ceil(Number(e.body.retry_after ?? 900) / 60) }));
      else setError(t("login.error"));
    }
  };

  return (
    <Dialog
      title={hasPassword ? t("set.pwChange") : t("set.pwSetBtn")}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-ghost btn-sm" type="button" onClick={onClose}>
            {t("cancel")}
          </button>
          <button className="btn btn-primary btn-sm" type="button" disabled={!ok || busy} onClick={save}>
            {hasPassword ? t("set.pwChange") : t("set.pwSetBtn")}
          </button>
        </>
      }
    >
      {hasPassword && (
        <div className="field">
          <label htmlFor="pw0">{t("set.pwCur")}</label>
          <input className="text" id="pw0" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
        </div>
      )}
      <div className="field">
        <label htmlFor="pw1">{t("set.pwNew")}</label>
        <input className="text" id="pw1" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
        <div className={`meter ${s < 2 && next ? "hot" : ""}`}>
          <div className="top">
            <span />
            <b>{next ? t(s < 2 ? "set.pwWeak" : s < 3 ? "set.pwOk" : "set.pwStrong") : ""}</b>
          </div>
          <div className="bar">
            <i style={{ width: `${(s / 4) * 100}%` }} />
          </div>
        </div>
      </div>
      <div className="field">
        <label htmlFor="pw2">{t("set.pwAgain")}</label>
        <input className="text" id="pw2" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
        <span className="err">{mismatch ? t("set.pwMismatch") : error}</span>
      </div>
    </Dialog>
  );
}

function LoginLink() {
  const { t, digitsOf } = useApp();
  const [url, setUrl] = useState("");
  const [left, setLeft] = useState(0);

  useEffect(() => {
    if (left <= 0) return;
    const id = setInterval(() => setLeft((v) => Math.max(0, v - 1)), 1000);
    return () => clearInterval(id);
  }, [left > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  const make = async () => {
    const { token, valid_for } = await api.newLink();
    setUrl(`${location.origin}${location.pathname}#t=${token}`);
    setLeft(valid_for);
  };
  const mmss = `${String(Math.floor(left / 60)).padStart(2, "0")}:${String(left % 60).padStart(2, "0")}`;
  return (
    <>
      <button className="btn btn-ghost btn-sm" type="button" onClick={() => void make()}>
        <Icon name="key" size={18} />
        {t("set.linkMake")}
      </button>
      {url && (
        <div style={{ width: "100%" }}>
          <CodeBlock text={url} />
          <span className="countdown">{left > 0 ? t("set.linkValid", { m: digitsOf(mmss) }) : t("set.linkExpired")}</span>
        </div>
      )}
    </>
  );
}

/** "Edge · Windows" out of a User-Agent string. */
export function deviceName(ua: string): string {
  const browser =
    /Edg\//.test(ua) ? "Edge" : /OPR\/|Opera/.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : /curl/i.test(ua) ? "curl" : "";
  const os = /Windows/.test(ua)
    ? "Windows"
    : /Android/.test(ua)
      ? "Android"
      : /iPhone|iPad/.test(ua)
        ? "iOS"
        : /Mac OS X|Macintosh/.test(ua)
          ? "macOS"
          : /Linux/.test(ua)
            ? "Linux"
            : "";
  return [browser, os].filter(Boolean).join(" · ") || ua.slice(0, 40) || "?";
}

function Sessions() {
  const { t, toast } = useApp();
  const ago = useAgo();
  const [rows, setRows] = useState<SessionRow[]>([]);
  const load = () => api.sessions().then((r) => setRows(r.sessions)).catch(() => {});
  useEffect(() => {
    void load();
  }, []);
  const now = Date.now() / 1000;
  return (
    <div style={{ width: "100%" }}>
      {rows.map((s) => (
        <div className="session" key={s.id}>
          <span className="who">
            {deviceName(s.agent)} {s.current && <span className="badge water">{t("set.thisDevice")}</span>}
          </span>
          {s.current ? (
            <span />
          ) : (
            <button
              className="btn btn-ghost btn-sm"
              type="button"
              onClick={async () => {
                await api.revoke(s.id);
                toast(t("set.revoked"));
                void load();
              }}
            >
              {t("set.revoke")}
            </button>
          )}
          <span className="meta">
            <span className="mono" dir="ltr">
              {s.ip}
            </span>
            <Sep />
            {s.current ? t("now") : ago(now - s.last_seen)}
          </span>
        </div>
      ))}
    </div>
  );
}

/** The parts of the settings, each with its own address (#/settings/bak): id, title, icon. */
export const SETTINGS = [
  ["sec", "set.sec", "shield"],
  ["upd", "set.updates", "update"],
  ["tg", "set.telegram", "bell"],
  ["use", "set.usage", "gauge"],
  ["bak", "set.backup", "download"],
  ["look", "set.look", "palette"],
] as const;

export function SettingsPage({
  section,
  onSection,
  hasPassword,
  onPasswordSet,
  updates,
}: {
  /** The part shown. None: the first one, and on a phone the list of them. */
  section?: string;
  onSection: (id?: string) => void;
  hasPassword: boolean;
  onPasswordSet: () => void;
  updates?: React.ReactNode;
}) {
  const { t, lang, setLang, theme, setTheme, digits, setDigits, low, setLow, toast } = useApp();
  const [dialog, setDialog] = useState(false);
  const [backup, setBackup] = useState<"save" | "restore" | null>(null);
  const at = SETTINGS.some(([id]) => id === section) ? section : "sec";
  const row = (title: string, text: string, control: React.ReactNode) => (
    <div className="set-row">
      <div>
        <h3>{title}</h3>
        {text && <p>{text}</p>}
      </div>
      <div className="ctl">{control}</div>
    </div>
  );

  return (
    <div className={`page is-on settings ${section ? "has-section" : ""}`}>
      <nav className="settings-nav" aria-label={t("page.settings")}>
        {SETTINGS.map(([id, label, icon]) => (
          <button
            key={id}
            type="button"
            aria-current={at === id ? "true" : undefined}
            onClick={() => onSection(id)}
          >
            <Icon name={icon} size={18} />
            {t(label)}
            <span className="chev">
              <Icon name="chevron" size={16} />
            </span>
          </button>
        ))}
      </nav>
      <div className="settings-body" key={at}>
        <button className="btn btn-quiet btn-sm settings-back" type="button" onClick={() => onSection()}>
          <Icon name="back" size={18} />
          {t("page.settings")}
        </button>
        {at === "sec" && (
        <Card title={t("set.sec")} id="set-sec">
          {row(
            t("set.pw"),
            t(hasPassword ? "set.pwSet" : "set.pwNone"),
            <button className="btn btn-ghost btn-sm" type="button" onClick={() => setDialog(true)}>
              <Icon name="key" size={18} />
              {t(hasPassword ? "set.pwChange" : "set.pwSetBtn")}
            </button>,
          )}
          {row(t("set.link"), t("set.linkText"), <LoginLink />)}
          {row(t("set.sessions"), t("set.sessionsText"), <Sessions />)}
        </Card>
        )}
        {at === "upd" && <div id="set-upd">{updates}</div>}
        {at === "tg" && (
          <div id="set-tg">
            <TelegramSection />
          </div>
        )}
        {at === "use" && (
          <Card title={t("set.usage")} id="set-use">
            <UsageSettingsRows row={row} />
          </Card>
        )}
        {at === "bak" && (
        <Card title={t("set.backup")} id="set-bak">
          {row(
            t("set.backupSave"),
            t("set.backupSaveText"),
            <button className="btn btn-ghost btn-sm" type="button" onClick={() => setBackup("save")}>
              <Icon name="download" size={18} />
              {t("bak.download")}
            </button>,
          )}
          {row(
            t("set.backupRestore"),
            t("set.backupRestoreText"),
            <button className="btn btn-ghost btn-sm" type="button" onClick={() => setBackup("restore")}>
              <Icon name="upload" size={18} />
              {t("rst.go")}
            </button>,
          )}
        </Card>
        )}
        {at === "look" && (
        <Card title={t("set.look")} id="set-look">
          {row(t("set.lang"), "", <Seg value={lang} options={[["fa", "فارسی"], ["en", "English"]]} onChange={setLang} />)}
          {row(t("set.theme"), "", <Seg value={theme} options={[["night", t("set.night")], ["dawn", t("set.dawn")]]} onChange={setTheme} />)}
          {lang === "fa" && row(t("set.digits"), "", <Seg value={digits} options={[["fa", t("set.digitsFa")], ["latin", t("set.digitsLatin")]]} onChange={setDigits} />)}
          {row(t("set.motion"), t("set.motionText"), <Seg value={low ? "low" : "full"} options={[["full", t("set.motionFull")], ["low", t("set.motionLow")]]} onChange={(v) => setLow(v === "low", true)} />)}
        </Card>
        )}
      </div>
      {backup === "save" && <BackupDialog onClose={() => setBackup(null)} />}
      {backup === "restore" && <RestoreDialog onClose={() => setBackup(null)} onDone={() => {}} />}
      {dialog && (
        <PasswordDialog
          hasPassword={hasPassword}
          onClose={() => setDialog(false)}
          onSaved={() => {
            setDialog(false);
            onPasswordSet();
            toast(t("set.pwSaved"), "ok");
          }}
        />
      )}
    </div>
  );
}
