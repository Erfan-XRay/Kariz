# VPNs through Kariz: L2TP/IPsec, IKEv2, L2TP

A VPN server (strongSwan, libreswan, xl2tpd, Windows RRAS, a MikroTik) on the exit side, its
clients connecting to the entry side. Kariz forwards UDP ports, and these VPNs run over UDP
once NAT traversal is on, so no change to Kariz is needed.

## The ports

| VPN | Forward (UDP) |
|---|---|
| IKEv2 | `500, 4500` |
| L2TP/IPsec | `500, 4500` (L2TP's 1701 travels inside IPsec) |
| L2TP without IPsec | `1701` (not encrypted by itself) |

In the panel's tunnel wizard (and on a tunnel's edit page), **Fill in for a VPN** under the ports
fills these in and sets the protocol to UDP. In a config file:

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
