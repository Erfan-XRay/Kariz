import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { ApiError, api, isPrivatePath } from "./api";
import type { CheckReply, ForwardSpec, PairRequest, ServerInfo } from "./api";
import { Desert } from "./Desert";
import { useApp } from "./store";
import { Dialog, Icon, Seg, useFocusTrap } from "./ui";
import { Checklist, opError, useOp } from "./ops";
import { useNetworks } from "./Networks";
import { GreChoice, linkBetween } from "./GreChoice";
import { MuxFields, MuxToggle, emptyMux, muxSpecOf, muxToSpec } from "./MuxFields";
import { TlsChoice, emptyTls, tlsReady } from "./TlsChoice";
import { EncryptionChoice, cipherOf, cipherReady } from "./EncryptionChoice";
import { QuicObfs, obfsOf } from "./QuicObfs";
import { SMART_NEW, SmartQuic, smartOf, tooOldForQuic } from "./SmartQuic";
import { KcpFields, emptyKcp, kcpSpecOf, kcpToSpec } from "./PaqetFields";
import { PerIpLimit, perIpOf } from "./PerIpLimit";
import { SockoptFields, emptySockopt, hasSockopt, sockoptBad, sockoptOf } from "./SockoptFields";
import { UdpFlows, udpFlowsOf } from "./UdpFlows";
import { ProxyProtocol, proxyOf } from "./ProxyProtocol";
import type { ProxyChoice } from "./ProxyProtocol";
import { Choice, More, noteOf, pairOf } from "./Choice";
import { BenchPanel, benchLabel, isV6 } from "./Benchmark";
import type { BenchChoice } from "./Benchmark";
import { MUX_OPTIONAL, TRANSPORTS, hostPort, joinTransport, transportLabel, transportName } from "./transport";
import { DATAGRAM, PortPresets } from "./PortPresets";
import { BackupPorts, BackupReady, backupName, backupServers, backupSpot } from "./Backup";
import { AddPath, Paths, onePathWhy, paqetPaths, pathsOf } from "./Paths";
import { FIRST_TUNNEL_PORT, firstTunnelPort, freeTunnelPort, hostOf, portOf, portsInUse } from "./ports";

export const PROFILES = ["balanced", "ultraspeed", "gaming"] as const;
export const NAME = /^[a-z0-9][a-z0-9-]{0,31}$/;

/** A tunnel name made from the names of its two servers ("tehran-1" and "fra" give "tehran-1-fra"), or "" when nothing usable is left. */
export function suggestName(entry: string, exit: string): string {
  const part = (x: string) => x.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  return [part(entry), part(exit)].filter(Boolean).join("-").slice(0, 32).replace(/-+$/, "");
}

/** "443, 8080-8090, 2053=53" as forwards; the piece that is wrong if one is. */
export function parsePorts(text: string, protocol: string, host: string): { forwards: ForwardSpec[]; bad?: string } {
  const forwards: ForwardSpec[] = [];
  const port = (s: string) => (/^\d{1,5}$/.test(s) && +s >= 1 && +s <= 65535 ? +s : null);
  for (const raw of text.split(",")) {
    const bit = raw.trim();
    if (!bit) continue;
    const [left, right] = bit.split("=").map((x) => x.trim());
    const range = left.match(/^(\d+)-(\d+)$/);
    if (range) {
      const a = port(range[1]);
      const b = port(range[2]);
      if (a === null || b === null || b < a || right !== undefined || forwards.length + (b - a + 1) > 200) return { forwards, bad: bit };
      for (let p = a; p <= b; p++) forwards.push({ listen: `0.0.0.0:${p}`, target: `${host}:${p}`, protocol });
      continue;
    }
    const l = port(left);
    const r = right === undefined ? l : port(right);
    if (l === null || r === null) return { forwards, bad: bit };
    forwards.push({ listen: `0.0.0.0:${l}`, target: `${host}:${r}`, protocol });
  }
  if (forwards.length === 0) return { forwards, bad: "" };
  return { forwards };
}

/** The addresses a server can be dialed at, best first: the one set for it, the panel's own host name (for the panel's server), its public IPv4, its IPv6. */
export function addressesOf(s: ServerInfo): string[] {
  const out: string[] = [];
  const add = (a?: string | null) => {
    if (a && !out.includes(a)) out.push(a);
  };
  add(s.addr);
  if (s.local && !/^(localhost|127\.|\[?::1\]?$)/.test(location.hostname)) add(location.hostname.replace(/^\[|\]$/g, ""));
  add(s.ip4);
  add(s.ip6);
  return out;
}

export { hostOf, portOf };

/** The transports most people need, each by what it is good for, and under them the special ones. */
const COMMON = ["tcp", "auto", "kcp"];

/** The last step: read it over, then build. */
const LAST = 3;

/** The server most of the tunnels enter at, else the panel's own, else the first: a guess to start from. */
function likelyEntry(online: ServerInfo[]): string {
  const entries = (s: ServerInfo) => s.tunnels.filter((x) => (x.forwards ?? []).length > 0).length;
  const best = [...online].sort((a, b) => entries(b) - entries(a) || +b.local - +a.local)[0];
  return best?.id ?? "";
}

export function Wizard({ servers, onClose }: { servers: ServerInfo[]; onClose: () => void }) {
  const { t, num, lang, toast } = useApp();
  const online = servers.filter((s) => s.online);
  const [on, setOn] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useFocusTrap(box);
  const [step, setStep] = useState(0);
  // The furthest step seen: any step up to it opens with a click on its number.
  const [seen, setSeen] = useState(0);
  const [back, setBack] = useState(false);
  // "Next" was pressed on a step with something wrong: what is wrong is shown until it is put right.
  const [tried, setTried] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [name, setName] = useState("");
  // The name follows the two servers picked (tehran-frankfurt) until one is typed.
  const [nameTouched, setNameTouched] = useState(false);
  // With only two servers there is nothing to choose: both are filled in, and one button swaps them.
  const [entry, setEntry] = useState(() => (online.length === 2 ? likelyEntry(online) : ""));
  const [exit, setExit] = useState(() => (online.length === 2 ? (online.find((s) => s.id !== likelyEntry(online))?.id ?? "") : ""));
  const [mode, setMode] = useState("reverse");
  const [transport, setTransport] = useState<string>("tcp");
  const [muxOn, setMuxOn] = useState(true);
  const [profile, setProfile] = useState<string>("balanced");
  const [listenPort, setListenPort] = useState(String(FIRST_TUNNEL_PORT));
  // Until a port is typed, the wizard picks a free one.
  const [portTouched, setPortTouched] = useState(false);
  const [dialHost, setDialHost] = useState("");
  // The host the accepting side listens on: every IPv4 address, every address (IPv6 too) when it is dialed at
  // its IPv6 address, or (for a tunnel that was made over a private network) its private one. Paqet is IPv4
  // only and never over a private network: every IPv4 address.
  const [netId, setNetId] = useState("");
  const paqet = transport === "paqet";
  const { networks, links } = useNetworks();
  // A tunnel can have more addresses to dial: the ones after `dialHost`, in order. `listing`: they are asked
  // for, so the one address is shown as a list too.
  const [others, setOthers] = useState<string[]>([]);
  const [listing, setListing] = useState(false);
  const onePath = onePathWhy(transport, muxOn);
  const more = paqet ? paqetPaths(others, links) : others;
  const listed = !onePath && !netId && (listing || more.length > 0);
  const paths = listed ? pathsOf(dialHost, more) : [dialHost];
  const listenHost = !paqet && paths.some(isV6) ? "[::]" : "0.0.0.0";
  const [wsPath, setWsPath] = useState("/");
  const [wsHost, setWsHost] = useState("");
  const [sni, setSni] = useState("");
  const [mux, setMux] = useState(emptyMux());
  const [kcp, setKcp] = useState(emptyKcp());
  const [tls, setTls] = useState(emptyTls());
  const [enc, setEnc] = useState<string>("auto");
  const [encAck, setEncAck] = useState(false);
  // Sealed QUIC (obfs) is on unless it is turned off: it is what makes QUIC work where it is filtered.
  const [obfs, setObfs] = useState(true);
  // The transports of a smart tunnel: QUIC as well, unless one of its servers does not know it there.
  const [kinds, setKinds] = useState(SMART_NEW);
  // The server whose address was typed: it is not guessed again until another server accepts the connections.
  const [dialFor, setDialFor] = useState("");
  // The address and port are filled in, and shown as one line until they are to be changed.
  const [where, setWhere] = useState(false);
  const [ports, setPorts] = useState("");
  const [protocol, setProtocol] = useState("tcp");
  const [target, setTarget] = useState("127.0.0.1");
  const [perIp, setPerIp] = useState("");
  const [udpFlows, setUdpFlows] = useState("");
  const [sockopt, setSockopt] = useState(emptySockopt());
  const [proxy, setProxy] = useState<ProxyChoice>("off");
  const [pool, setPool] = useState<number | undefined>();
  const [check, setCheck] = useState<{ entry: CheckReply; exit: CheckReply } | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const [opId, setOpId] = useState<string | null>(null);
  const op = useOp(opId);
  // A backup server: a second entry to the same exit, made right after the tunnel itself.
  const [adding, setAdding] = useState(false);
  const [backup, setBackup] = useState("");
  // (A backup server uses the same transports.)
  const oldForQuic = tooOldForQuic(servers, [entry, exit, backup]);
  const smartKinds = oldForQuic.length ? kinds.filter((k) => k !== "quic") : kinds;
  const [spareId, setSpareId] = useState<string | null>(null);
  const [spareError, setSpareError] = useState("");
  const spareOp = useOp(spareId);

  useEffect(() => {
    const id = requestAnimationFrame(() => setOn(true));
    return () => cancelAnimationFrame(id);
  }, []);

  const serverName = (id: string) => servers.find((s) => s.id === id)?.name ?? id;
  const takenNames = useMemo(() => new Set(servers.flatMap((s) => s.tunnels.map((x) => x.name))), [servers]);
  useEffect(() => {
    if (nameTouched || !entry || !exit) return;
    const base = suggestName(serverName(entry), serverName(exit));
    if (!NAME.test(base)) return;
    // a second tunnel between the same two is "-2", and so on
    let guess = base;
    for (let n = 2; takenNames.has(guess); n++) guess = `${base.slice(0, 31 - String(n).length)}-${n}`;
    setName(guess);
  }, [entry, exit, nameTouched]); // eslint-disable-line react-hooks/exhaustive-deps

  // A server that became the entry or the exit is not a backup for it any more.
  useEffect(() => {
    if (backup && (backup === entry || backup === exit)) setBackup("");
  }, [backup, entry, exit]);
  const spareChoices = entry && exit ? backupServers(servers, entry, exit) : [];

  /** Picks a side's server; the one that is on the other side now changes places with it. */
  const pick = (side: "entry" | "exit", id: string) => {
    const [mine, other, setMine, setOther] = side === "entry" ? ([entry, exit, setEntry, setExit] as const) : ([exit, entry, setExit, setEntry] as const);
    if (id === other) setOther(mine);
    setMine(id);
  };

  // A benchmark result chosen: its direction, transport (with mux, as the benchmark measured it), the private
  // network of a GRE path, and the IPv6 address of an IPv6 path (or back to the IPv4 one from an IPv6 address).
  const applyBench = (c: BenchChoice) => {
    setMode(c.mode);
    setTransport(c.transport === "tcpmux" ? "tcp" : c.transport);
    setMuxOn(true);
    setNetId(c.network ?? "");
    setTried(false);
    if (c.host && (c.path === "ipv6" || isV6(dialHost))) {
      setDialHost(c.host);
      setDialFor(c.mode === "reverse" ? entry : exit);
    }
    if (c.sni) setSni(c.sni);
    toast(t("bench.applied", { t: benchLabel(c.transport), mode: t(`bench.mode.${c.mode}`) }), "ok");
  };
  const acceptor = mode === "reverse" ? entry : exit;
  const dialer = mode === "reverse" ? exit : entry;
  const parsed = useMemo(() => parsePorts(ports, protocol, target.trim() || "127.0.0.1"), [ports, protocol, target]);
  const greLink = netId ? linkBetween(links, netId, entry, exit) : undefined;
  // The tunnel listens on the private address of the server that accepts it, in either mode.
  const greAddr = greLink ? (greLink.a === acceptor ? greLink.addr_a : greLink.addr_b) : "";
  // One address becomes a list of them; the private network the tunnel runs over is its first.
  const addPath = () => {
    if (greAddr) {
      setDialFor(acceptor);
      setDialHost(greAddr);
      setNetId("");
    }
    setListing(true);
    setWhere(true);
  };
  const udp = transport === "quic" || transport === "kcp";
  const isWs = transport === "ws" || transport === "wss";

  // The accepting server's address, as the other one reaches it. A new tunnel starts from
  // the best guess (the address set for it, else the one the panel sees) until one is typed.
  const acceptorServer = servers.find((s) => s.id === acceptor);
  const addrChoices = acceptorServer ? addressesOf(acceptorServer) : [];
  useEffect(() => {
    if (!acceptorServer || dialFor === acceptor) return;
    setDialHost(addrChoices[0] ?? "");
  }, [acceptor, servers]); // eslint-disable-line react-hooks/exhaustive-deps

  // The other addresses were the accepting server's: another one starts without them.
  useEffect(() => setOthers([]), [acceptor]);

  // Paqet runs over the public IPv4 addresses only: a private network is let go, and an IPv6 address to dial
  // gives way to the accepting server's IPv4 one.
  const ipv4Choices = addrChoices.filter((a) => !isV6(a));
  // (Once, when Paqet is chosen or the accepting server changes: an IPv6 address typed afterwards is not
  // replaced under the cursor, it gets the IPv4-only error.)
  useEffect(() => {
    if (!paqet) return;
    if (netId) setNetId("");
    if (dialHost && paqetPaths([dialHost], links).length === 0 && ipv4Choices[0]) setDialHost(ipv4Choices[0]);
  }, [paqet, acceptor]); // eslint-disable-line react-hooks/exhaustive-deps

  // The port a new tunnel listens on starts at 3080 and moves up past the ports the accepting
  // server's other tunnels hold: 3080, then 3081, then 3082. It follows the choice of server
  // and transport (auto needs one more port), and stops once a port is typed.
  const takenPorts = useMemo(() => portsInUse(acceptorServer), [acceptorServer]);
  const suggestedPort = String(freeTunnelPort(takenPorts, transport));
  useEffect(() => {
    if (!portTouched) setListenPort(suggestedPort);
  }, [portTouched, suggestedPort]);

  const request = (): PairRequest => ({
    name,
    entry,
    exit,
    mode,
    transport: joinTransport(transport, muxOn).core,
    profile,
    listen: `${listenHost}:${listenPort}`,
    dial: hostPort(paths[0] ?? "", listenPort),
    fallbacks: paths.length > 1 ? paths.slice(1).map((h) => hostPort(h, listenPort)) : undefined,
    network: netId || undefined,
    pool,
    ws_path: isWs ? wsPath : undefined,
    ws_host: isWs && wsHost.trim() ? wsHost.trim() : undefined,
    // A server name typed for a self-signed certificate is not sent with a real one: the
    // other side checks a real one against the name it was issued for (tls_host).
    tls_sni: transport === "wss" && tls.mode === "self" && sni.trim() ? sni.trim() : undefined,
    mux: muxSpecOf(mux, transport, muxOn),
    kcp: kcpSpecOf(kcp, transport, profile),
    encryption: cipherOf(enc, transport),
    quic_obfs: obfsOf(obfs, transport),
    auto_transports: smartOf(smartKinds, transport),
    max_conns_per_ip: perIpOf(perIp).value,
    udp_max_flows: protocol.includes("udp") ? udpFlowsOf(udpFlows).value : undefined,
    entry_sockopt: sockoptOf(sockopt, "entry", transport),
    exit_sockopt: sockoptOf(sockopt, "exit", transport),
    proxy_protocol: proxyOf(proxy, protocol),
    tls_cert: transport === "wss" && tls.mode !== "self" && tls.cert ? tls.cert : undefined,
    tls_key: transport === "wss" && tls.mode !== "self" && tls.key ? tls.key : undefined,
    tls_host: transport === "wss" && tls.mode !== "self" && tls.cert && tls.host ? tls.host.toLowerCase() : undefined,
    forwards: parsed.forwards,
  });

  const problem = (s: number): string => {
    if (s === 0) {
      if (!entry || !exit) return t("wz.pickBoth");
      if (entry === exit) return t("wz.samePick");
      if (!name) return t("wz.nameEmpty");
      if (!NAME.test(name)) return t("wz.nameBad");
      if (takenNames.has(name)) return t("wz.nameTaken");
      if (adding && !backup) return t("bs.needPick");
    }
    if (s === 1) {
      if (parsed.bad !== undefined) return parsed.bad ? t("wz.badPorts", { bit: parsed.bad }) : t("wz.portsEmpty");
      if (perIpOf(perIp).bad) return t("perip.bad");
      if (protocol.includes("udp") && udpFlowsOf(udpFlows).bad) return t("udpflows.bad");
    }
    if (s === 2) {
      if (!/^\d{1,5}$/.test(listenPort) || +listenPort < 1 || +listenPort > 65535) return t("wz.port", { server: serverName(acceptor) });
      if (!dialHost.trim() && !netId) return t("wz.dial", { server: serverName(acceptor), other: serverName(dialer) });
      if (paqet && isV6(dialHost)) return t("paqet.ip");
      if (isWs && !wsPath.startsWith("/")) return t("wz.wsPath");
      if (transport === "wss" && !tlsReady(tls)) return t(tls.mode === "own" ? "tls.needOwn" : "tls.needCert");
      if (!cipherReady(enc, transport, encAck)) return t("enc.needAck");
      if (muxToSpec(mux).bad) return t(`mux.${muxToSpec(mux).bad}`) + ": " + t("mux.badValue");
      const bad = transport === "paqet" ? kcpToSpec(kcp, profile).bad : undefined;
      if (bad) return t(`kcp.bad.${bad}`);
      if (hasSockopt(transport) && sockoptBad(sockopt)) return t(`sockopt.bad.${sockoptBad(sockopt)}`);
    }
    return "";
  };
  const why = tried ? problem(step) : "";
  // The first step's error belongs to the servers or to the name.
  const atBackup = step === 0 && !!why && why === t("bs.needPick");
  const atName = step === 0 && !!why && !atBackup && !!entry && !!exit && entry !== exit;
  const addressOff = !netId && (!dialHost.trim() || (paqet && isV6(dialHost)));

  const go = async (to: number) => {
    setError("");
    // On the way forward every step has to be right; the first that is not is the one shown.
    for (let s = step; s < to; s++) {
      if (!problem(s)) continue;
      setTried(true);
      if (s === 0 && entry && exit && problem(0) !== t("bs.needPick")) requestAnimationFrame(() => document.getElementById("wz-name")?.focus());
      if (s === 2 && (addressOff || !/^\d{1,5}$/.test(listenPort))) setWhere(true);
      if (s === step) return;
      to = s;
    }
    if (to === step) return;
    if (!problem(to)) setTried(false);
    setBack(to < step);
    setStep(to);
    setSeen(Math.max(seen, to));
    if (to === LAST && !opId) {
      setChecking(true);
      setCheck(null);
      try {
        setCheck(await api.tunnelCheck(request()));
      } catch (e) {
        setError(e instanceof ApiError ? opError(t, e.code, new Map(servers.map((x) => [x.id, x.name]))) : String(e));
      } finally {
        setChecking(false);
      }
    }
  };

  // A new step starts from its top, with its question read out.
  useEffect(() => {
    body.current?.scrollTo(0, 0);
    const ports = step === 1 && matchMedia("(pointer: fine)").matches ? document.getElementById("wz-ports") : null;
    (ports ?? heading.current)?.focus({ preventScroll: true });
  }, [step]);

  // No address is known for the server: the field to type it in is open from the start, and stays open.
  useEffect(() => {
    if (step === 2 && addressOff) setWhere(true);
  }, [step, addressOff]);

  const conflict = (c: CheckReply | undefined, id: string) => {
    if (!c || c.ok) return "";
    const first = c.conflicts[0];
    return first ? t("wz.taken", { server: serverName(id), who: first.process ?? `port ${first.port}` }) : (c.error ?? "");
  };
  const conflicts = [conflict(check?.entry, entry), conflict(check?.exit, exit)].filter(Boolean);

  const build = async () => {
    setError("");
    try {
      const r = await api.createTunnel(request());
      setOpId(r.op);
    } catch (e) {
      setError(e instanceof ApiError && e.code === "busy" ? t("wz.busy") : e instanceof ApiError ? opError(t, e.code, new Map(servers.map((x) => [x.id, x.name]))) : String(e));
    }
  };

  // The tunnel is up: its backup is next. Whatever comes of it, the tunnel stays.
  const spare = backup ? backupSpot(request(), backup, servers) : null;
  const mainUp = op?.state === "done";
  useEffect(() => {
    if (!mainUp || !spare || spareId || spareError) return;
    api
      .addBackup({ main: name, name: backupName(serverName(backup), serverName(exit), new Set([...takenNames, name])), entry: backup, dial: spare.host, port: +spare.port })
      .then((r) => setSpareId(r.op))
      .catch((e) => setSpareError(e instanceof ApiError ? opError(t, e.code, new Map(servers.map((x) => [x.id, x.name]))) : String(e)));
  }, [mainUp]); // eslint-disable-line react-hooks/exhaustive-deps
  const spareRuns = mainUp && !!backup && !spareError && (!spareOp || spareOp.state === "running");
  const spareWhy = spareError || (spareOp?.state === "failed" ? opError(t, spareOp.error, new Map(servers.map((x) => [x.id, x.name]))) : "");

  const running = !!opId && (!op || op.state === "running" || spareRuns);
  const labels = [t("wz.s1"), t("wz.s2"), t("wz.s3"), t("wz.s4")];
  const dir = lang === "fa" ? -1 : 1;

  // Closing it throws the answers away: asked first, once there are some.
  const leave = () => {
    if (running) return;
    if (opId || (step === 0 && !ports && !nameTouched)) return onClose();
    setLeaving(true);
  };
  const leaveNow = useRef(leave);
  leaveNow.current = leave;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector(".dialog-backdrop[role=dialog], .menu-list")) return;
      leaveNow.current();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);

  // What the folded groups of each step hold now, on the line that stands for them.
  const muxShown = muxOn || !MUX_OPTIONAL.includes(transport);
  const muxSpec = muxToSpec(mux);
  const kcpSpec = kcpToSpec(kcp, profile);
  const kcpNote = transport === "paqet" && kcpSpec.spec ? t("kcp.custom") : t("kcp.fromProfile");
  const sockoptSet = !!(sockoptOf(sockopt, "entry", transport) || sockoptOf(sockopt, "exit", transport));
  const selfSigned = transport === "wss" && tls.mode === "self";
  const plainTcp = transport === "tcp" && !muxOn;
  const udpPorts = protocol.includes("udp");
  const kindNote = noteOf(
    [
      transport !== "quic" && pairOf(t("enc.title"), t(`enc.${enc}`)),
      transport === "quic" && obfs && "obfs",
      pairOf("mux", t(muxShown ? "mux.on" : "mux.off")),
      sockoptSet && t("sockopt.title"),
    ],
    [],
  );
  const whereNote = noteOf(
    [
      isWs && wsPath !== "/" && pairOf(t("wz.wsPath"), wsPath),
      isWs && wsHost && pairOf("Host", wsHost),
      selfSigned && sni && pairOf("SNI", sni),
      plainTcp && pool !== undefined && pairOf(t("wz.pool"), num(pool)),
    ],
    [isWs && t("wz.wsPath"), isWs && t("wz.wsHost"), selfSigned && t("wz.sni"), plainTcp && t("wz.pool")],
  );
  const connNote = noteOf([kindNote, isWs && wsPath !== "/" && whereNote], []);
  const portsNote = noteOf(
    [
      perIp && pairOf(t("perip.title"), perIp),
      udpPorts && udpFlows && pairOf(t("udpflows.title"), udpFlows),
      !!proxyOf(proxy, protocol) && pairOf(t("proxy.short"), proxy),
    ],
    [t("perip.title"), udpPorts && t("udpflows.title"), protocol !== "udp" && t("proxy.short")],
  );

  const err = why || error;
  const done = mainUp && !spareRuns;
  const failed = op?.state === "failed";
  const address = netId ? (greAddr ? `${greAddr}:${listenPort}` : "") : paths.map((h) => hostPort(h, listenPort)).join(" → ");
  const settled = [!!entry && !!exit, step > 1 || (step === 1 && parsed.bad === undefined), step > 2].filter(Boolean).length;
  const route = entry && exit ? [serverName(entry), serverName(exit)] : null;
  const sketch = <Sketch entry={entry && serverName(entry)} exit={exit && serverName(exit)} level={done ? 1 : failed ? 0.4 : opId ? 0.9 : settled * 0.25} />;

  return createPortal(
    <div
      ref={box}
      className={`wizard ${on ? "is-on" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label={t("wz.titleNew")}
      onKeyDown={(e) => {
        // Enter in a field is "Next" (a field that uses Enter itself says so by stopping it).
        const at = e.target as HTMLElement;
        if (e.key !== "Enter" || e.defaultPrevented || e.nativeEvent.isComposing || step >= LAST) return;
        if (!(at instanceof HTMLInputElement) || at.type === "checkbox" || at.type === "radio" || at.closest(".tls-choice, .bench, .dialog")) return;
        e.preventDefault();
        void go(step + 1);
      }}
    >
      <Desert mood="soft" />
      <div className="wz-top">
        <h2>{t("wz.titleNew")}</h2>
        <ol className="steps" aria-label={t("wz.steps")}>
          {labels.map((label, i) => (
            <li key={label} className={opId && i < LAST ? "done" : done || i < step ? "done" : i === step ? "now" : ""}>
              <button className="step-btn" type="button" aria-current={i === step ? "step" : undefined} disabled={i === step || i > seen || !!opId} onClick={() => void go(i)}>
                <span className="step-n">{done || i < step ? <Icon name="check" size={16} /> : num(i + 1)}</span>
                <span className="step-name">{label}</span>
              </button>
            </li>
          ))}
        </ol>
        <button className="x-btn" type="button" onClick={leave} disabled={running} aria-label={t("close")}>
          <Icon name="x" />
        </button>
      </div>

      <div className="wz-body" ref={body}>
        <div className={`wz-inner ${step === LAST ? "is-alone" : ""}`}>
          <div className={`wz-step ${back ? "back" : ""}`} key={step} style={{ ["--dir" as string]: dir }}>
            {step === 0 && (
              <>
                <Question head={heading} title={t("wz.q1")} lead={t("wz.lead1")} />
                <div className="pair">
                  <Picker label={t("wz.entry")} note={t("wz.entryNote")} servers={servers} value={entry} onPick={(id) => pick("entry", id)} />
                  <div className="pair-mid">
                    <button className="btn btn-ghost btn-sm" type="button" disabled={!entry && !exit} onClick={() => (setEntry(exit), setExit(entry))} title={t("te.swap")}>
                      <Icon name="arrange" size={18} />
                      <span>{t("wz.swap")}</span>
                    </button>
                  </div>
                  <Picker label={t("wz.exit")} note={t("wz.exitNote")} servers={servers} value={exit} onPick={(id) => pick("exit", id)} />
                </div>
                {online.length < 2 && <p className="err small">{t("tun.needTwo")}</p>}
                {why && !atName && !atBackup && (
                  <p className="err small" role="alert">
                    {why}
                  </p>
                )}
                {(entry && exit) || nameTouched ? (
                  <div className="field wz-name">
                    <label htmlFor="wz-name">{t("wz.name")}</label>
                    <input
                      className="text mono"
                      id="wz-name"
                      dir="ltr"
                      autoComplete="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      value={name}
                      placeholder="tehran-frankfurt"
                      aria-invalid={atName}
                      aria-describedby={atName ? "wz-err" : "wz-name-help"}
                      onChange={(e) => {
                        setNameTouched(e.target.value !== "");
                        setName(e.target.value.toLowerCase());
                      }}
                    />
                    {atName ? (
                      <span className="err" id="wz-err" role="alert">
                        {why}
                      </span>
                    ) : (
                      <span className="help" id="wz-name-help">
                        {t(nameTouched || !name ? "wz.nameHelp" : "wz.nameAuto")}
                      </span>
                    )}
                  </div>
                ) : null}
                {spareChoices.length > 0 &&
                  (adding ? (
                    <div className="wz-backup">
                      <Picker label={t("bs.pick")} note={t("bs.what", { exit: serverName(exit) })} servers={spareChoices} value={backup} onPick={setBackup} />
                      {atBackup && <Wrong text={why} />}
                      <button
                        className="btn btn-quiet btn-sm"
                        type="button"
                        onClick={() => {
                          setAdding(false);
                          setBackup("");
                        }}
                      >
                        <Icon name="x" size={16} />
                        {t("bs.none")}
                      </button>
                    </div>
                  ) : (
                    <div className="wz-backup">
                      <button className="btn btn-ghost btn-sm" type="button" onClick={() => setAdding(true)}>
                        <Icon name="plus" size={18} />
                        {t("bs.add")}
                      </button>
                      <span className="help">{t("bs.sub")}</span>
                    </div>
                  ))}
              </>
            )}

            {step === 1 && (
              <>
                <Question head={heading} title={t("wz.q4")} lead={t("wz.lead4", { entry: serverName(entry), exit: serverName(exit) })} />
                <div className="field wz-narrow">
                  <label htmlFor="wz-ports">{t("wz.ports")}</label>
                  <input
                    className="text mono"
                    id="wz-ports"
                    dir="ltr"
                    autoComplete="off"
                    value={ports}
                    placeholder="443, 8080-8090"
                    aria-invalid={!!why && parsed.bad !== undefined}
                    aria-describedby="wz-ports-help"
                    onChange={(e) => setPorts(e.target.value)}
                  />
                  {why && parsed.bad !== undefined && (
                    <span className="err" role="alert">
                      {why}
                    </span>
                  )}
                  <span className="help" id="wz-ports-help">
                    {t("wz.portsHelp")}
                  </span>
                  {(parsed.forwards.length > 0 || parsed.bad) && (
                    <div className="port-chips" aria-live="polite">
                      {parsed.forwards.slice(0, 24).map((f) => (
                        <span className="pchip" key={f.listen + f.target}>
                          {portOf(f.listen)}
                          {portOf(f.listen) !== portOf(f.target) && <small>→ {portOf(f.target)}</small>}
                        </span>
                      ))}
                      {parsed.forwards.length > 24 && <span className="pchip">+{num(parsed.forwards.length - 24)}</span>}
                      {parsed.bad && <span className="pchip bad">{parsed.bad}</span>}
                    </div>
                  )}
                </div>
                <div className="field">
                  <span className="label">{t("wz.protocol")}</span>
                  <Seg value={protocol} options={[["tcp", "TCP"], ["udp", "UDP"], ["tcp+udp", "TCP+UDP"]]} onChange={setProtocol} label={t("wz.protocol")} />
                  <span className="help">{t("wz.protoHelp")}</span>
                </div>
                {/* What the transport does to a VPN's packets is said where the transport is chosen. */}
                <PortPresets
                  ports={ports}
                  protocol={protocol}
                  transport="auto"
                  onPick={(p, proto) => {
                    setPorts(p);
                    setProtocol(proto);
                  }}
                />
                <More title={t("more.title")} note={portsNote} show={!!why && parsed.bad === undefined}>
                  <div className="more-fields wz-narrow">
                    <div className="field">
                      <label htmlFor="wz-target">{t("wz.targetHost")}</label>
                      <input className="text mono" id="wz-target" dir="ltr" value={target} onChange={(e) => setTarget(e.target.value.trim())} />
                      <span className="help">{t("wz.targetHelp", { exit: serverName(exit) })}</span>
                    </div>
                    <PerIpLimit id="wz-perip" value={perIp} onChange={setPerIp} />
                    <UdpFlows id="wz-udpflows" value={udpFlows} onChange={setUdpFlows} protocol={protocol} />
                    <ProxyProtocol value={proxy} onChange={setProxy} protocol={protocol} />
                  </div>
                </More>
                {why && parsed.bad === undefined && <Wrong text={why} />}
              </>
            )}

            {step === 2 && (
              <>
                <Question head={heading} title={t("wz.q2")} lead={t("wz.lead2")} />
                <div className="field">
                  <span className="label" id="wz-tr">
                    {t("wz.transport")}
                  </span>
                  <div className="trs" role="group" aria-labelledby="wz-tr">
                    {[...COMMON, ...TRANSPORTS.filter((x) => !COMMON.includes(x))].map((x) => (
                      <button key={x} type="button" className={`tr ${COMMON.includes(x) ? "is-main" : ""}`} aria-pressed={transport === x} aria-labelledby={`tr-${x}`} aria-describedby={`tr-${x}-d`} onClick={() => setTransport(x)}>
                        <b id={`tr-${x}`}>{transportName(x)}</b>
                        <span id={`tr-${x}-d`}>{t(`wz.best.${x}`)}</span>
                      </button>
                    ))}
                  </div>
                  <span className="help" aria-live="polite">
                    {t(`wz.tr.${transport}`)}
                  </span>
                  {udpPorts && !DATAGRAM.includes(transport) && <span className="help warn">{t("preset.transport")}</span>}
                </div>
                <More title={t("wz.bench")} note={t("wz.benchNote")}>
                  <BenchPanel
                    entry={entry}
                    exit={exit}
                    profile={profile}
                    port={+suggestedPort || 0}
                    servers={servers}
                    applyLabel={t("bench.useWizard")}
                    currentLabel={t("bench.chosenWizard")}
                    context="wizard"
                    sni={sni}
                    isCurrent={(c) =>
                      c.transport === joinTransport(transport, muxOn).core &&
                      c.mode === mode &&
                      (isPrivatePath(c.path) ? c.network === netId : !netId) &&
                      (c.path === "ipv6") === (!netId && isV6(dialHost)) &&
                      !c.sni === !(transport === "wss" && sni)
                    }
                    onApply={applyBench}
                  />
                </More>
                <div className="grid-2 wz-grid">
                  <Choice label={t("wz.modeLabel")} value={mode} options={[["reverse", t("wz.mode.reverse")], ["direct", t("wz.mode.direct")]]} onChange={setMode} hint={t(`wz.mode.${mode}.d`)} />
                  <Choice label={t("wz.profile")} value={profile} options={PROFILES.map((p) => [p, t(`wz.pf.${p}`)])} onChange={setProfile} hint={t(`wz.pf.${profile}.d`)} />
                </div>

                {!where ? (
                  <div className="field">
                    <span className="label">{t("wz.q3")}</span>
                    <div className="given">
                      <Icon name="link" size={18} />
                      <div>
                        <span className="label">{t("wz.lead3", { acceptor: serverName(acceptor), dialer: serverName(dialer) })}</span>
                        <b className="mono" dir="ltr">
                          {address || "—"}
                        </b>
                      </div>
                      <button className="btn btn-ghost btn-sm" type="button" onClick={() => setWhere(true)}>
                        {t("wz.change")}
                      </button>
                    </div>
                    <PortNote />
                    {!onePath && !listed && !(netId && !greAddr) && <AddPath onAdd={addPath} />}
                  </div>
                ) : (
                  <fieldset className="wz-where">
                    <legend>{t("wz.q3")}</legend>
                    <p className="help">{t("wz.lead3", { acceptor: serverName(acceptor), dialer: serverName(dialer) })}</p>
                    {/* In a list of addresses a private network is one of them. */}
                    {paths.length < 2 && (
                      <GreChoice
                        value={netId}
                        onChange={(id) => {
                          setNetId(id);
                          setListing(false);
                        }}
                        networks={networks}
                        links={links}
                        entry={entry}
                        exit={exit}
                        acceptor={acceptor}
                        port={listenPort}
                        serverName={serverName}
                        blocked={paqet ? t("paqet.noNetwork") : undefined}
                      />
                    )}
                    <div className="grid-2 wz-grid">
                      {!listed && !netId && (
                        <div className="field">
                          <label htmlFor="wz-dial">{t("wz.dial", { server: serverName(acceptor), other: serverName(dialer) })}</label>
                          <input
                            className="text mono"
                            id="wz-dial"
                            dir="ltr"
                            autoComplete="off"
                            value={dialHost}
                            placeholder="203.0.113.5"
                            aria-invalid={!!why && addressOff}
                            onChange={(e) => {
                              setDialFor(acceptor);
                              setDialHost(e.target.value.trim());
                            }}
                          />
                          <span className="help">{t("wz.dialHelp")}</span>
                          {paqet && <span className="help">{t("paqet.ipv4Only")}</span>}
                          {(paqet ? ipv4Choices : addrChoices).length > 0 && (
                            <span className="addr-chips" role="group" aria-label={t("wz.dialSeen", { server: serverName(acceptor) })}>
                              {(paqet ? ipv4Choices : addrChoices).map((a) => (
                                <button
                                  key={a}
                                  type="button"
                                  className={`pchip as-btn ${a === dialHost ? "on" : ""}`}
                                  aria-pressed={a === dialHost}
                                  dir="ltr"
                                  onClick={() => {
                                    setDialFor(acceptor);
                                    setDialHost(a);
                                  }}
                                >
                                  {a}
                                </button>
                              ))}
                            </span>
                          )}
                        </div>
                      )}
                      <div className="field">
                        <label htmlFor="wz-port">{t("wz.port", { server: serverName(acceptor) })}</label>
                        <input
                          className="text mono"
                          id="wz-port"
                          dir="ltr"
                          inputMode="numeric"
                          autoComplete="off"
                          value={listenPort}
                          aria-invalid={!!why && !/^\d{1,5}$/.test(listenPort)}
                          onChange={(e) => {
                            setPortTouched(true);
                            setListenPort(e.target.value.trim());
                          }}
                        />
                        <PortNote />
                      </div>
                    </div>
                    {listed ? (
                      <Paths
                        id="wz-path"
                        transport={transport}
                        value={paths}
                        onChange={(list) => {
                          setDialFor(acceptor);
                          setDialHost(list[0] ?? "");
                          setOthers(list.slice(1));
                        }}
                        known={addrChoices}
                        links={links}
                        networks={networks}
                        entry={entry}
                        exit={exit}
                        acceptor={acceptor}
                        serverName={serverName}
                      />
                    ) : (
                      <AddPath why={onePath ? t(onePath) : netId && !greAddr ? t("paths.needLink") : undefined} onAdd={addPath} />
                    )}
                  </fieldset>
                )}
                {transport === "wss" && (
                  <TlsChoice
                    value={tls}
                    onChange={setTls}
                    server={acceptor}
                    serverName={serverName(acceptor)}
                    onHost={(h) => {
                      if (listed) return;
                      setDialFor(acceptor);
                      setDialHost(h);
                    }}
                  />
                )}
                <More title={t("more.title")} note={connNote} show={(!!why && !addressOff) || !!sni}>
                  {(isWs || plainTcp) && (
                    <div className="grid-2 wz-grid">
                      {isWs && (
                        <div className="field">
                          <label htmlFor="wz-ws">{t("wz.wsPath")}</label>
                          <input className="text mono" id="wz-ws" dir="ltr" value={wsPath} aria-invalid={!!why && !wsPath.startsWith("/")} onChange={(e) => setWsPath(e.target.value.trim())} />
                        </div>
                      )}
                      {isWs && (
                        <div className="field">
                          <label htmlFor="wz-wshost">{t("wz.wsHost")}</label>
                          <input className="text mono" id="wz-wshost" dir="ltr" value={wsHost} placeholder="cdn.example.com" onChange={(e) => setWsHost(e.target.value.trim())} />
                          <span className="help">{t("wz.wsHostHelp")}</span>
                        </div>
                      )}
                      {selfSigned && (
                        <div className="field">
                          <label htmlFor="wz-sni">{t("wz.sni")}</label>
                          <input className="text mono" id="wz-sni" dir="ltr" value={sni} placeholder="www.example.com" onChange={(e) => setSni(e.target.value.trim())} />
                          <span className="help">{t("wz.sniHelp")}</span>
                        </div>
                      )}
                      {plainTcp && (
                        <div className="field">
                          <label htmlFor="wz-pool">{t("wz.pool")}</label>
                          <input
                            className="text mono"
                            id="wz-pool"
                            dir="ltr"
                            inputMode="numeric"
                            value={pool ?? ""}
                            placeholder="8"
                            onChange={(e) => setPool(/^\d{1,3}$/.test(e.target.value.trim()) ? +e.target.value.trim() : undefined)}
                          />
                          <span className="help">{t("wz.poolHelp")}</span>
                        </div>
                      )}
                    </div>
                  )}
                  <EncryptionChoice value={enc} onChange={setEnc} transport={transport} ack={encAck} onAck={setEncAck} />
                  {transport === "quic" && <QuicObfs value={obfs} onChange={setObfs} />}
                  {transport === "auto" && <SmartQuic value={smartKinds} onChange={setKinds} old={oldForQuic} port={listenPort} />}
                  <MuxToggle transport={transport} value={muxOn} onChange={setMuxOn} />
                  {muxShown && (
                    <More title={t("mux.title")} note={muxSpec.spec ? t("mux.custom") : t("mux.fromProfile")} show={!!muxSpec.bad}>
                      <MuxFields value={mux} onChange={setMux} profile={profile} transport={transport} />
                    </More>
                  )}
                {hasSockopt(transport) && (
                  <More title={t("sockopt.title")} note={t(sockoptSet ? "sockopt.set" : "sockopt.unset")} show={!!why && !!sockoptBad(sockopt)}>
                    <SockoptFields value={sockopt} onChange={setSockopt} transport={transport} entryName={serverName(entry)} exitName={serverName(exit)} />
                  </More>
                )}
                  {paqet && (
                    <More title={t("kcp.title")} note={kcpNote} show={!!why && !!kcpSpec.bad}>
                      <KcpFields value={kcp} onChange={setKcp} profile={profile} />
                    </More>
                  )}
                </More>
                {why && <Wrong text={why} />}
              </>
            )}

            {step === LAST && (
              <>
                <Question head={heading} title={done ? t("wz.up", { name }) : failed ? t("wz.notUp", { name }) : opId ? name : t("wz.q5")} lead={opId ? undefined : t("wz.lead5")} />
                <div className="wz-hero">{sketch}</div>
                {!opId && (
                  <div className="review">
                    <Part title={t("wz.s1")} onEdit={() => void go(0)}>
                      <dt>{t("wz.name")}</dt>
                      <dd className="mono" dir="ltr">
                        {name}
                      </dd>
                      <dt>{t("wz.entry")}</dt>
                      <dd>{serverName(entry)}</dd>
                      <dt>{t("wz.exit")}</dt>
                      <dd>{serverName(exit)}</dd>
                      {spare && (
                        <>
                          <dt>{t("bs.title")}</dt>
                          <dd>
                            {serverName(backup)}
                            <BackupPorts main={request()} acceptor={spare.acceptor?.name ?? ""} port={spare.port} entry={serverName(backup)} />
                          </dd>
                        </>
                      )}
                    </Part>
                    <Part title={t("wz.s2")} onEdit={() => void go(1)}>
                      <dt>{t("wz.ports")}</dt>
                      <dd className="mono" dir="ltr">
                        {ports}
                      </dd>
                      <dt>{t("wz.protocol")}</dt>
                      <dd dir="ltr">{protocol.toUpperCase()}</dd>
                      <dt>{t("wz.targetHost")}</dt>
                      <dd className="mono" dir="ltr">
                        {target || "127.0.0.1"}
                      </dd>
                      {perIp && (
                        <>
                          <dt>{t("perip.title")}</dt>
                          <dd>{perIp}</dd>
                        </>
                      )}
                      {proxyOf(proxy, protocol) && (
                        <>
                          <dt>{t("proxy.short")}</dt>
                          <dd className="mono">{proxy}</dd>
                        </>
                      )}
                    </Part>
                    <Part title={t("wz.s3")} onEdit={() => void go(2)}>
                      <dt>{t("wz.transport")}</dt>
                      <dd>
                        <span className="mono">{transportLabel(joinTransport(transport, muxOn).core)}</span> · {t(`wz.mode.${mode}`)} · {t(`wz.pf.${profile}`)}
                      </dd>
                      {transport !== "quic" && enc !== "auto" && (
                        <>
                          <dt>{t("enc.title")}</dt>
                          <dd>{t(`enc.${enc}`)}</dd>
                        </>
                      )}
                      <dt>{t("wz.listens", { server: serverName(acceptor) })}</dt>
                      <dd className="mono" dir="ltr">
                        {netId ? address || t("wz.gre.new") : `${listenHost}:${listenPort}`}
                      </dd>
                      <dt>{t("wz.dials", { server: serverName(dialer) })}</dt>
                      <dd className="mono" dir="ltr">
                        {address || t("wz.gre.new")}
                      </dd>
                    </Part>
                  </div>
                )}
                {!opId && (
                  <div className="wz-check" role="status">
                    {checking ? (
                      <p className="muted small">
                        <span className="spinner" aria-hidden="true" /> {t("wz.checking")}
                      </p>
                    ) : conflicts.length > 0 ? (
                      conflicts.map((c) => (
                        <p className="err small" key={c}>
                          {c}
                        </p>
                      ))
                    ) : (
                      check && (
                        <p className="ok-line small">
                          <Icon name="check" size={16} /> {t("wz.free")}
                        </p>
                      )
                    )}
                  </div>
                )}
                {!(mainUp && !!backup) && <Checklist op={op} />}
                {mainUp && !!backup && (
                  <>
                    <h4 className="wz-part">{t("bs.making", { server: serverName(backup) })}</h4>
                    <Checklist op={spareOp} />
                    {spareWhy && (
                      <p className="err small" role="alert">
                        {t("bs.failed", { why: spareWhy })}
                      </p>
                    )}
                    {spareOp?.state === "done" && <BackupReady server={servers.find((s) => s.id === backup)!} />}
                  </>
                )}
                {done && !spareWhy && <p className="ok small">{t("tun.done")}</p>}
                {op?.state === "failed" && (
                  <div>
                    <p className="err small">{t("tun.failed", { why: opError(t, op.error, new Map(servers.map((x) => [x.id, x.name]))) })}</p>
                    <p className="muted small">{op.undone ? t("tun.undone") : t("tun.notUndone")}</p>
                  </div>
                )}
                {error && <Wrong text={error} />}
              </>
            )}
          </div>

          {step < LAST && (
            <aside className="wz-side" aria-label={t("wz.sofar")}>
              <h3>{t("wz.sofar")}</h3>
              {sketch}
              <dl className="wz-sum">
                <dt>{t("wz.name")}</dt>
                <dd className={name ? "mono" : "none"}>{name || "—"}</dd>
                <dt>{t("wz.ports")}</dt>
                <dd className={parsed.forwards.length ? "mono" : "none"} dir="ltr">
                  {parsed.forwards.length ? ports : "—"}
                </dd>
                <dt>{t("wz.transport")}</dt>
                <dd>
                  <span className="mono">{transportName(transport)}</span> · {t(`wz.pf.${profile}`)}
                </dd>
                <dt>{t("wz.who")}</dt>
                <dd>{route ? t("wz.whoDials", { a: serverName(dialer), b: serverName(acceptor) }) : "—"}</dd>
                {backup && (
                  <>
                    <dt>{t("bs.title")}</dt>
                    <dd>{serverName(backup)}</dd>
                  </>
                )}
              </dl>
            </aside>
          )}
        </div>
      </div>

      <div className="wz-foot">
        {step > 0 && !opId && (
          <button className="btn btn-ghost" type="button" onClick={() => void go(step - 1)}>
            <Icon name="back" size={18} />
            {t("wz.back")}
          </button>
        )}
        <div className="grow">
          {step < LAST && route && !err && (
            <span className="wz-mini">
              <span>{route[0]}</span>
              <Icon name="arrow" size={14} />
              <span>{route[1]}</span>
            </span>
          )}
        </div>
        {done && (
          <button className="btn btn-primary" type="button" onClick={onClose}>
            {t("wz.close")}
          </button>
        )}
        {op?.state === "failed" && (
          <>
            <button className="btn btn-ghost" type="button" onClick={onClose}>
              {t("wz.close")}
            </button>
            <button className="btn btn-primary" type="button" onClick={() => setOpId(null)}>
              {t("wz.retry")}
            </button>
          </>
        )}
        {!opId && step < LAST && (
          <button className="btn btn-primary" type="button" onClick={() => void go(step + 1)}>
            {step === LAST - 1 ? t("wz.review") : t("wz.nextTo", { step: labels[step + 1] })}
          </button>
        )}
        {!opId && step === LAST && (
          <button className="btn btn-primary" type="button" disabled={checking || conflicts.length > 0} onClick={() => void build()}>
            {t("wz.make")}
          </button>
        )}
      </div>
      {leaving && (
        <Dialog
          title={t("wz.leaveTitle")}
          onClose={() => setLeaving(false)}
          footer={
            <>
              <button className="btn btn-ghost btn-sm" type="button" onClick={onClose}>
                {t("wz.leave")}
              </button>
              <button className="btn btn-primary btn-sm" type="button" onClick={() => setLeaving(false)}>
                {t("wz.stay")}
              </button>
            </>
          }
        >
          <p className="small" style={{ margin: 0 }}>
            {t("wz.leaveText")}
          </p>
        </Dialog>
      )}
    </div>,
    document.body,
  );

  /** Which ports the accepting server's firewall has to let in. */
  function PortNote() {
    const server = serverName(acceptor);
    return (
      <>
        {!portTouched && suggestedPort !== String(firstTunnelPort(transport)) && (
          <span className="help">{t("wz.portMoved", { first: String(firstTunnelPort(transport)), server, port: suggestedPort })}</span>
        )}
        {transport === "auto" ? (
          <span className="help">{t(smartKinds.includes("quic") ? "wz.autoPortsQuic" : "wz.autoPorts", { server, tcp: listenPort, udp: listenPort, ws: String(+listenPort + 1) })}</span>
        ) : (
          !netId && <span className="help">{t(udp ? "wz.openUdp" : "wz.openTcp", { server, port: listenPort })}</span>
        )}
      </>
    );
  }
}

/** A step's question, and the line that says what it is about. */
function Question({ head, title, lead }: { head: React.RefObject<HTMLHeadingElement | null>; title: string; lead?: string }) {
  return (
    <header className="wz-ask">
      <h3 className="wz-q" ref={head} tabIndex={-1}>
        {title}
      </h3>
      {lead && <p className="wz-lead">{lead}</p>}
    </header>
  );
}

/** What is wrong with the step, at its end; it comes into view by itself. */
function Wrong({ text }: { text: string }) {
  const at = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    at.current?.scrollIntoView({ block: "nearest" }); // braces: newer browsers return a promise here, which is no clean-up
  }, [text]);
  return (
    <p className="err small" role="alert" ref={at}>
      {text}
    </p>
  );
}

/** A step's answers in the review, with the way back to them. */
function Part({ title, onEdit, children }: { title: string; onEdit: () => void; children: ReactNode }) {
  const { t } = useApp();
  return (
    <section className="review-card">
      <header>
        <h4>{title}</h4>
        <button className="btn btn-quiet btn-sm" type="button" onClick={onEdit} aria-label={`${t("wz.change")}: ${title}`}>
          {t("wz.change")}
        </button>
      </header>
      <dl className="kv">{children}</dl>
    </section>
  );
}

/** The tunnel as it takes shape: two shafts, and the water that fills the channel between them step by step. */
function Sketch({ entry, exit, level }: { entry: string; exit: string; level: number }) {
  const { t } = useApp();
  return (
    <div className="wz-draw" aria-hidden="true">
      <div className="wz-ends">
        <span className={entry ? "" : "none"}>{entry || t("wz.review.entry")}</span>
        <span className={exit ? "" : "none"}>{exit || t("wz.review.exit")}</span>
      </div>
      <svg className="wz-sketch" viewBox="0 0 280 92">
        <path className="ground" d="M0 20H280" />
        <path className={`mound ${entry ? "on" : ""}`} d="M24 20a16 11 0 0 1 32 0Z" />
        <path className={`mound ${exit ? "on" : ""}`} d="M224 20a16 11 0 0 1 32 0Z" />
        <path className="bed" d="M40 22V66Q140 84 240 66V22" />
        <path className="flow" d="M40 58V66Q140 84 240 66V58" pathLength={1} style={{ strokeDashoffset: 1 - level }} />
      </svg>
    </div>
  );
}

export function Picker({ label, note, servers, value, onPick }: { label: string; note: string; servers: ServerInfo[]; value: string; onPick: (id: string) => void }) {
  const { t } = useApp();
  return (
    <div className="field">
      <span className="label">{label}</span>
      <p className="side-note">{note}</p>
      <div className="pick-list" role="radiogroup" aria-label={label}>
        {servers.map((s) => (
          <button key={s.id} type="button" role="radio" aria-checked={value === s.id} aria-disabled={!s.online} className="pick" onClick={() => s.online && onPick(s.id)}>
            <span className="radio" />
            <span>
              <span className="nm">{s.name}</span>
              <span className="mt">{s.online ? (s.ip4 ?? s.ip6 ?? `Kariz ${s.version}`) : t("wz.offline")}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
