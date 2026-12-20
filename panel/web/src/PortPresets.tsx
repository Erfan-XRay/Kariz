import { useApp } from "./store";

/** Ports filled in one click for a service that needs a known set of them. */
const PRESETS: { id: string; ports: string; protocol: string }[] = [
  // IKE (500) and NAT-T (4500): IKEv2, and L2TP/IPsec, whose L2TP (1701) rides inside IPsec.
  { id: "ipsec", ports: "500, 4500", protocol: "udp" },
  // L2TP without IPsec.
  { id: "l2tp", ports: "1701", protocol: "udp" },
];

/** The same port list, whatever its spacing. */
const same = (a: string, b: string) => a.replace(/\s+/g, "") === b.replace(/\s+/g, "");

/** Transports that carry a packet without waiting for an earlier lost one. */
const DATAGRAM = ["quic", "kcp", "paqet", "auto"];

/**
 * One-click port sets for VPNs (L2TP/IPsec, IKEv2, L2TP) under the ports field, and a note on the
 * transport when one is chosen: a VPN inside a TCP-based tunnel waits behind every lost packet.
 */
export function PortPresets({
  ports,
  protocol,
  transport,
  onPick,
}: {
  ports: string;
  protocol: string;
  transport: string;
  onPick: (ports: string, protocol: string) => void;
}) {
  const { t, lang } = useApp();
  const active = PRESETS.find((p) => same(p.ports, ports) && protocol === p.protocol);
  return (
    <div className="field">
      <span className="label">{t("preset.title")}</span>
      <div className="addr-chips" style={{ marginTop: 0 }}>
        {PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            className={`pchip as-btn ${active?.id === p.id ? "on" : ""}`}
            aria-pressed={active?.id === p.id}
            onClick={() => onPick(p.ports, p.protocol)}
          >
            {t(`preset.${p.id}`)}
            <small dir="ltr">UDP {p.ports}</small>
          </button>
        ))}
      </div>
      {active && (
        <span className="help">
          {t(`preset.${active.id}.d`)} {!DATAGRAM.includes(transport) && t("preset.transport")}{" "}
          <a href={`https://erfan-xray.github.io/Kariz/${lang === "fa" ? "fa/" : ""}docs/vpn/`} target="_blank" rel="noopener noreferrer">
            {t("preset.guide")}
          </a>
        </span>
      )}
    </div>
  );
}
