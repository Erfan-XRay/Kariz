# VPNs through Kariz: IKEv2, L2TP/IPsec, L2TP, WireGuard, OpenVPN, OpenConnect

A VPN server (strongSwan, xl2tpd, WireGuard, OpenVPN, ocserv, a MikroTik, a panel that runs them)
on the exit side, its clients connecting to the entry side. Kariz forwards the VPN's ports like
any others: nothing in Kariz changes for a VPN.

## The ports

| VPN | Forward (UDP) |
|---|---|
| IKEv2 | `500, 4500` |
| L2TP/IPsec | `500, 4500` (L2TP's 1701 travels inside IPsec) |
| L2TP without IPsec | `1701` (not encrypted by itself) |
| WireGuard | `51820` (AmneziaWG: its own port) |
| OpenVPN over UDP | `1194` |
| OpenVPN over TCP | `1194`, TCP |
| OpenConnect (ocserv) | `443`, TCP and UDP (DTLS on UDP; without it, TCP only and slower) |

These are the default ports; a server set to others needs those instead. In the panel's tunnel
wizard (and on a tunnel's edit page), **Fill in for a VPN** under the ports fills them in and sets
the protocol; the ports can still be edited. A tunnel carries one protocol setting for all its
ports, so OpenVPN over UDP and over TCP are two tunnels (or one with TCP+UDP). In a config file:

```toml
[[forward]]
listen = "0.0.0.0:500"
target = "127.0.0.1:500"
protocol = "udp"

[[forward]]
listen = "0.0.0.0:4500"
target = "127.0.0.1:4500"
protocol = "udp"
```

## Why IPsec works: NAT traversal

IPsec's data (ESP) is IP protocol 50, not UDP, and Kariz does not carry it. But the VPN server
sees its clients through the exit server's address, as from behind a NAT. IKE notices that
(NAT detection) and puts ESP inside UDP 4500 (NAT-T), which Kariz forwards like any UDP port.

- **On the server, always encapsulate:** `forceencaps = yes` in strongSwan's connection (or
  `encapsulation = yes` in swanctl.conf), so nothing depends on the detection.
- **Windows clients of L2TP/IPsec** refuse a server that is behind NAT (here it looks like it is)
  until a registry value is set, then a restart:

  ```
  reg add HKLM\SYSTEM\CurrentControlSet\Services\PolicyAgent /v AssumeUDPEncapsulationContextOnSendRule /t REG_DWORD /d 2 /f
  ```

  IKEv2 on Windows, Android, iOS and macOS needs nothing.
- **A client without NAT-T** (rare) needs raw ESP: carry it over a private network between the
  two servers ([GRE, VXLAN](networks.md)) with a DNAT rule of your own for protocol 50.

## WireGuard, OpenVPN, OpenConnect

Nothing special: the server sees its clients from the exit server's address, each on its own
port, which these protocols handle. Set the clients' MTU lower inside a tunnel (WireGuard 1280,
OpenVPN `tun-mtu 1400` with `mssfix`), and keep OpenVPN on UDP where the clients allow it: OpenVPN
over TCP inside a TCP-based tunnel is TCP over TCP twice.

## The tunnel

- **Transport:** `quic` or `kcp`. They carry each packet on its own, so a lost one does not hold
  back the ones behind it; a VPN inside a TCP-based tunnel (`tcp`, `ws`, `wss`) does TCP over TCP
  for everything inside it and slows down hard on a lossy path. The `gaming` profile and packet
  duplication help on very lossy paths ([UDP and games](udp-and-games.md)).
- **MTU:** IPsec and the tunnel both add headers. If the VPN connects but pages hang half loaded,
  lower the MTU or clamp MSS on the VPN server (1300 is a safe start), and turn on IKEv2
  fragmentation (`fragmentation = yes`): its messages with certificates are large.
- **Keepalive:** a UDP flow ends after 60 s without packets (`tuning.udp_timeout_secs`). NAT-T's
  keepalive (20 s by default) keeps it open; do not turn it off.
- **Many clients** share the exit server's address, each on its own source port: NAT-T tells them
  apart. Raise **UDP clients per port** in the wizard if more than 4,096 connect at once.

## Check it

On the VPN server, the clients show up from the exit server's address with port 4500:
`swanctl --list-sas` (or `ipsec statusall`). In the panel, the tunnel's UDP flows count the
connected clients.
