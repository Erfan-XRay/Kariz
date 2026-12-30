# Transports

The transport is how the tunnel travels between the two servers. It is one line,
`tunnel.transport`, and must be the same on both sides.

```mermaid
flowchart TD
    A{Does UDP reach the<br/>other server reliably?} -->|no, or unsure| B{Is there a CDN or<br/>reverse proxy in between?}
    A -->|yes| C{Is the path lossy?<br/>long, international, throttled}
    B -->|yes| WS[ws / wss]
    B -->|no| TM[tcpmux, wss to look like HTTPS,<br/>or paqet when TCP passes and UDP does not]
    C -->|yes| K[kcp<br/>or quic with BBR]
    C -->|no| TM2[tcpmux<br/>or quic]
```

| Transport | What goes over the network | Use it when |
|---|---|---|
| `tcp` | one TCP connection per user connection | simple setups, the most speed on one connection |
| `tcpmux` | a few long-lived TCP connections carrying all user connections | many user connections; fewer connections between the servers |
| `ws` | WebSocket over TCP (HTTP) | behind a CDN or reverse proxy that talks HTTP to the origin |
| `wss` | WebSocket over TLS (HTTPS) | behind a CDN, or on its own to look like an HTTPS site |
| `quic` | QUIC over UDP: streams and datagrams, TLS 1.3 | UDP flows without head-of-line blocking; paths where UDP works well |
| `kcp` | KCP over UDP, every packet encrypted, optional FEC | lossy links where TCP collapses; games |
| [`paqet`](paqet.md) | the same encrypted KCP, in raw TCP segments with no handshake (IPv4, Linux) | UDP is blocked or throttled but TCP gets through |

Everything except `quic` runs the same layers on top: the handshake (mutual
authentication with the token, X25519 for forward secrecy), AEAD records, and mux.

## `tcp` and `tcpmux`

`tcp` opens one tunnel connection per user connection. In reverse mode the exit keeps
`pool` connections ready so a new user does not wait for the handshake; in direct mode
the user's first bytes ride along with the handshake.

`tcpmux` is `tcp` with mux: a few long-lived connections, each carrying many streams
with their own flow control. Opening a stream costs no round trip. On Linux, Kariz sets
`TCP_NOTSENT_LOWAT` on these connections so the kernel does not hold a backlog that
UDP packets and new streams would wait behind.

Both are the fastest choice on a clean path. On a lossy one, TCP's congestion control
halves its rate on every loss: at 1 % loss on a 60 ms path, about 2 Mbit/s.

## `ws` and `wss`

A WebSocket that looks like a browser's, over plain HTTP (`ws`) or TLS (`wss`). They
work through CDNs and reverse proxies ([guide](CDN.md)).

- **Early data** (`ws.early_data = true` on the dialer) puts the tunnel hello inside
  the upgrade request, saving a round trip through the CDN.
- **Anything that is not a valid upgrade** on the configured path gets the `404` page of
  a stock nginx.
- **`wss` certificates:** a real one (Let's Encrypt), reloaded when the files change, or
  a self-signed one pinned on the dialer with `tls.pin_sha256` (`kariz pin cert.pem`).
- Keep pings at 90 s or less behind a CDN, which closes idle WebSockets after about
  100 s. `kariz check` warns otherwise.

## `quic`

QUIC (quinn), over UDP:

- Each user connection is its own QUIC stream: a lost packet delays only its own
  stream.
- UDP flows travel as QUIC datagrams. Packets too large for a datagram (above about
  1,200 bytes) go on the flow's stream instead, so they still arrive.
- Both sides prove the token with mutual TLS 1.3 using keys derived from it: no
  certificate files.
- Congestion control: `cubic` (default), `bbr` (keeps its speed under random loss, but
  fills queues; experimental in quinn) or `newreno`.
- The handshake reads as HTTP/3 (ALPN `h3`, SNI of the remote host), unless `obfs` is on.

Some networks throttle or block UDP, and UDP on port 443 in particular. Treat `quic` as
an option for paths where UDP works, with `tcpmux` or `wss` as the fallback.

### `obfs`

QUIC's first packets can be read by anyone, so a network that looks for QUIC (and filters
by the SNI in it) can spot and drop it even where other UDP passes. `obfs = true` in
`[tunnel.quic]`, on both sides, seals every UDP packet with a key derived from the token
(ChaCha20-Poly1305, as `kcp` does): on the wire there is no QUIC header or version to
match, and the port answers nothing that was not sealed with the token. It changes nothing
inside: the TLS 1.3 handshake and the streams run as before.

- It costs 28 bytes a packet (QUIC's packet size is lowered by as much, so the packets on
  the wire stay the same size) and some CPU.
- Both sides must agree. A side that does not speak it sees noise, and the other side
  times out connecting. In the panel's tunnel wizard it is a switch under the transport,
  on by default for `quic`.
- It hides the protocol, not the fact that UDP flows to this address; where all UDP is
  blocked it does not help (use `tcpmux` or `wss`).

The link between the panel and a server can be `quic` too, and that one is always sealed, with no
setting: [The web panel](panel.md#connect-another-server).

## `kcp`

KCP is an ARQ protocol over UDP that resends aggressively and keeps its rate under
loss, where TCP collapses.

- **Every UDP packet is sealed** with a key from the token, so the port answers nothing
  else and KCP's headers are hidden. The handshake, records and mux run inside it as
  over TCP.
- **Presets** from gentle to aggressive (`normal`, `fast`, `fast2`, `fast3`) or
  `manual`.
- **FEC** (`fec_data` / `fec_parity`): Reed-Solomon parity rebuilds lost packets without
  a resend. The gaming profile turns on 10 / 3.
- **UDP flows travel beside KCP's stream**, never waiting for a lost segment. With FEC
  on, lost ones are mostly rebuilt. `datagrams = false` keeps them in the stream
  instead.
- **Its window can overfill a small path.** The default (1024 packets) is sized for
  fast links; about bandwidth x RTT / 1300 packets queues less.

KCP runs in user space, a packet at a time, so on localhost it reaches a fraction of
TCP's speed (hundreds of Mbit/s). Between two servers this rarely matters.

## `paqet`

Paqet carries the packets of `kcp` (sealed with the token, with the same presets, FEC and
windows) inside raw TCP segments instead of UDP datagrams. Each segment looks like data on an
established TCP connection, and there is no handshake. It is for routes that block or throttle
UDP but let TCP through.

- **Nothing to set up.** The tunnel service opens the raw socket and adds the host firewall
  rules Paqet needs, and removes them when the tunnel stops.
- **IPv4 only, and not over GRE or VXLAN**: inside a private network a filter sees only the
  outer packets, so Paqet gains nothing there. The panel offers neither for Paqet.
- **The same settings as `kcp`:** the profile, `[tunnel.mux]`, `[tunnel.kcp]` and `[tuning]`.
- **It needs a path that passes TCP without a handshake.** A stateful firewall in front of a
  server that drops such segments stops it (`handshake timed out`).

The whole guide, with examples and troubleshooting: [Paqet over raw TCP](paqet.md).

## `wss` with a real certificate

By default a listening `wss` side serves a self-signed certificate that the dialing side pins.
In the panel you can instead choose *Let's Encrypt*, give a domain (or a public IPv4 address) that
points at the listening server, and press the button: the server runs
`kariz-manager tunnel-cert`, which stops whatever holds port 80 for a few seconds, gets the
certificate, and sets up the renewal timer. The tunnel then names the files under
`/etc/letsencrypt/live/` (`tunnel.tls.cert` / `key`), reloads them when they are renewed, and the
dialing side checks the certificate against the web's roots (no pin).

**A certificate of your own** works the same way: choose *Your own* and give the paths of its
full chain and its private key on the listening server (PEM, without a passphrase: absolute
paths ending in `.pem`, `.crt`, `.cer` or `.key`) and the domain (or IPv4 address) it is for.
Before the tunnel is changed, the server checks that the files are there and that the key is the
certificate's. It must be a certificate browsers trust (from acme.sh, your provider, a CA), since
the dialing side checks it against the web's roots; Kariz does not renew it, but the tunnel reads
the new files by itself when you do. The listening server needs 2.7.0-beta.1 or newer.

The dialing side checks it against **the name it was issued for**: the panel sets that as its
`tls.sni`, so it does not matter which address the side dials (a private GRE address, another
address of the server) or which WebSocket *Host* it sends. A certificate checked against another
name is refused, and the listening side logs `received fatal alert: BadCertificate`; in a config
written by hand, set `tls.sni` to the certificate's domain or address.

## smart (`auto`)

`transport = "auto"`, *smart* in the panel, is for networks where you do not know which way gets
through, or where a way that worked stops working. The listening side opens all of these at once:

| Transport | Port |
|---|---|
| `tcpmux` | TCP, the tunnel's port |
| `kcp` | UDP, the same port number |
| `ws` | TCP, the next port (the WebSocket path is made from the token) |
| `quic` | UDP, the next port, always [sealed](#quic) |
| `wss` | TCP, two ports after (the same path as `ws`) |

The first three are what a tunnel uses unless you choose. From 3.1 the list is yours, with its order: in
the panel under *More options*, *What smart uses, in order*. A new tunnel there starts with `tcpmux`, `kcp`,
`ws` and `quic`, and `wss` is one press away; a tunnel made before keeps what it had. Every server of the
tunnel has to run 3.1.0-beta.1 or newer for it. In a config file, the same on both sides:

```toml
[tunnel]
transport = "auto"
auto_transports = ["quic", "tcpmux", "wss"]
```

The `wss` of a smart tunnel needs no certificate from you: the listening side makes one when it starts, and
the two sides prove themselves to each other with the token inside the connection.

The dialing side tries them in the order of the list and uses the first that gets through. When a way
does not answer within a second the next one is tried beside it, and the first of the list still wins
if it gets through within two seconds, so a silent network costs seconds. It always
multiplexes and pings every 2 seconds (`tunnel.mux.ping_interval_secs` changes it), so a link that
goes quiet is dropped after about 4 seconds and made again over whichever way gets through.

It needs these ports open on the listening side; one that is closed only takes that way out. If a
port other than `tcpmux`'s cannot be bound, that transport is left out (and logged); `tcpmux` must bind. `[tunnel.kcp]` applies to its
KCP part; `[tunnel.ws]` and `[tunnel.tls]` are not used.

## More than one address

The dialing side can have up to four addresses of the other server, in the order you prefer them:
its IPv6 and its IPv4, or its address on a [private network](networks.md) between the two. When
IPv6 stops, the tunnel goes on over IPv4, and the other way round. In the panel this is *Add a
backup address*, next to the tunnel's address.

```toml
[tunnel]
transport = "kcp"
remote = "[2001:db8::5]:3080"
fallback_remotes = ["203.0.113.5:3080", "10.77.0.2:3080"]
```

| Transport | More than one address |
|---|---|
| `auto` (*smart*) | yes, from 3.0 |
| `tcpmux`, `ws`, `wss`, `kcp`, `quic` | yes, from 3.1, with mux on |
| `paqet` | from 3.1, with mux on: public IPv4 addresses only |
| `tcp` (no mux) | no, one address |

The version is that of the dialing side; the other one needs nothing new. An `auto` tunnel prefers
every transport on the first address to any on the second, and so on. They are tried side by side, so with
the first address dead it is on the next one about 3 seconds later, however many transports it has. The listening side must listen
on every address: `0.0.0.0:3080`, or `[::]:3080` when one of them is IPv6 (that takes IPv4 too).

A tunnel with more than one address pings every 2 seconds, like *smart*, so it notices in about 4
seconds that it has to move (`tunnel.mux.ping_interval_secs` changes it).

A GRE or VXLAN link runs over the servers' own IPv4 or IPv6 addresses and stops when those do, so
a link over IPv4 is no way out of a broken IPv4: keep an address of the other kind in the list.

### Leaving a way, and coming back

- **A way that keeps dropping is left alone.** Two connections in a row that end within a minute
  put it aside for 10 minutes, then 20, 40, up to 2 hours. It is still tried last, when nothing
  else gets through. A connection that holds for 10 minutes clears its record.
- **The better way is taken up again.** While the tunnel is on a later way, the earlier ones are
  tried every 10 minutes. One that holds for 30 seconds is used again. Connections that are open
  end where they started; new ones take the better way.

`kariz status` and the panel say which transport and address are in use, and the panel's Telegram
bot tells you when they change.

## Modes and transports

Every transport works in both modes. The listening side needs its port reachable:
TCP for `tcp`, `tcpmux`, `ws`, `wss` and `paqet`, UDP for `quic` and `kcp`. For `paqet`, Kariz
opens its own host firewall; a firewall in front of the server still has to let the TCP port through.
