# Docker

Kariz's container image carries both programs, `kariz` (the tunnel) and `kariz-panel` (the web
panel and its agent), built from this source tree. One image, two ways to run it:

| Command | What it runs |
|---|---|
| `panel` (the default) | `kariz-panel serve`: the web panel, and the tunnels of the server it runs on |
| `agent` | `kariz-panel agent`: connects this server to a panel somewhere else |

A container has no systemd, so both run their tunnels as child processes of themselves
(`services = "process"`, see [A host without systemd](panel.md#a-host-without-systemd)).

## Build

From the root of the repository:

```bash
docker build -t kariz .
```

The image is built on the machine's own architecture (amd64 or arm64): Node builds the
panel's web app, Rust builds the static musl binaries, and the result is based on Alpine. It
also has `ip` (private GRE and VXLAN links, [networks](networks.md)), `iptables`
([paqet](paqet.md)'s firewall rules) and `ping` (path MTU). The binaries are in
`/usr/local/bin`; the example configs in `/usr/share/kariz/configs`.

## Run the panel

[`compose.yaml`](../compose.yaml) at the root does the same as the first `docker run` below,
with named volumes and `KARIZ_HOST` from your environment:

```bash
KARIZ_HOST=203.0.113.5 docker compose up -d
```

Or directly:

```bash
docker run -d --name kariz-panel --restart unless-stopped --network host \
  -v kariz-panel-etc:/etc/kariz-panel \
  -v kariz-panel-data:/var/lib/kariz-panel \
  -v kariz-panel-tunnels:/etc/kariz \
  -e KARIZ_HOST=203.0.113.5 \
  kariz panel
```

On its first start the container writes `/etc/kariz-panel/panel.toml` (with a random secret
path) and a self-signed certificate in `/var/lib/kariz-panel`, and prints the panel's address
and a one-time sign-in link:

```text
kariz: panel address: https://203.0.113.5:28443/k-7f3a9c2e/
kariz: sign-in link (works once, valid 60 minutes):
kariz:   https://203.0.113.5:28443/k-7f3a9c2e/#t=...
```

Open the link and sign in, then set a password in *Settings*. On later starts the address is
printed again but no new link is made; make one when you need it:

```bash
docker exec kariz-panel kariz-panel login-link -c /etc/kariz-panel/panel.toml --host 203.0.113.5
```

`KARIZ_HOST` is how the browser reaches the panel: the server's address or domain name.
Without it the printed link says `localhost`, which only works from the server itself.

### Settings of the first start

| Variable | Default | What |
|---|---|---|
| `KARIZ_HOST` | `localhost` | The address or domain the printed address and sign-in link use |
| `KARIZ_PANEL_PORT` | `28443` | The panel's HTTPS port |
| `KARIZ_AGENT_PORT` | `29001` | Where agents connect: TCP and UDP, and the next port (TCP and UDP) for `wss` and `quic`. Empty: the panel takes no agents |
| `KARIZ_PANEL_PASSWORD` | — | The admin password (10 characters or more); with it no sign-in link is printed |

They are used only when `panel.toml` does not exist yet. Afterwards the settings in the volume
at `/etc/kariz-panel/panel.toml` are what counts: edit that file and restart, or mount your own
there. Keep `services = "process"` in it, and set anything else the panel's settings allow
(`cert_file` and `key_file`, `release_api` and `release_key`, no `agent_listen` at all; see
[The web panel](panel.md#files)).

## Add a server (an agent)

In the panel, *Servers*, *Add server* gives a join code and a command for the other server. In
a container that command is:

```bash
docker run -d --name kariz-agent --restart unless-stopped --network host \
  -v kariz-agent-etc:/etc/kariz-panel \
  -v kariz-agent-tunnels:/etc/kariz \
  kariz agent --join kz1_...
```

or, with `compose.yaml` on that server:

```bash
KARIZ_JOIN_CODE=kz1_... docker compose --profile agent up -d agent
```

The code works once. The agent writes `/etc/kariz-panel/agent.toml` (its identity and the
panel's address and token) and connects; the volume keeps it from then on. A restart with the
code still in the command or `KARIZ_JOIN_CODE` does not join again: the saved identity is kept.
To join with a new code (*Reconnect* in the panel), start the agent container without its
`/etc/kariz-panel` volume (the tunnels in `/etc/kariz` stay; with compose:
`docker compose --profile agent rm -sf agent`, remove the project's `kariz-agent-etc` volume,
then `KARIZ_JOIN_CODE=... docker compose --profile agent up -d agent`).

## Network, ports and capabilities

The examples use `--network host` (`network_mode: host` in `compose.yaml`), which is what a
Linux server wants: the panel, the agents' port and every tunnel listen on the host's own
interfaces, and private network links (GRE, VXLAN) use the host's stack.

- **Open in the server's firewall:** the panel's port for you, the agents' port and the next
  port for your other servers (TCP and UDP), and each tunnel's listening ports for its users.
- **Capabilities:** the container runs as root with Docker's default capabilities, which
  already include binding ports and raw sockets. Add `--cap-add NET_ADMIN` (in `compose.yaml`:
  `cap_add: [NET_ADMIN]`) for [paqet](paqet.md)'s firewall rules and for
  [private networks](networks.md) (GRE, VXLAN).
- **Bridge networking** (`-p 28443:28443`, without `--network host`) works for trying the
  panel on a local machine, but every port a tunnel or an agent needs must be published in
  advance, and paqet and private network links cannot reach the host's stack. On Docker
  Desktop, host networking is not the host's network; this image is meant for a Linux server.

## Data in the volumes

| Path | What |
|---|---|
| `/etc/kariz-panel/panel.toml` | the panel's settings |
| `/etc/kariz-panel/agent.toml` | the agent's identity and the panel's address |
| `/var/lib/kariz-panel` | the panel's database and certificate |
| `/etc/kariz` | the tunnels' configuration files (`NAME.toml`) |

Keep them: they hold the panel, the servers it knows, the agents' keys and the tunnels. A
backup from *Settings* covers the panel's database ([Backup and restore](panel.md#backup-and-restore)).

## Updating

The panel's update button needs systemd to swap its program ([Updating](panel.md#updating)), so
in a container update the image and recreate the container instead:

```bash
git pull    # or your fork
docker compose build --pull
docker compose up -d
```

The volumes, the settings and the tunnels stay. Update an agent the same way (build, then
`KARIZ_JOIN_CODE=... docker compose --profile agent up -d agent`), or update the other servers
from the panel as usual; a server whose agent itself runs in a container is best updated by
recreating its container.

## Known limits

- **Tunnels stop with the container** and do not start again by themselves when it starts
  (there is no service manager to start them, as [A host without systemd](panel.md#a-host-without-systemd)
  says). Start them in the panel; a running agent reconnects to the panel by itself.
- **Logs:** the panel's *Logs* page reads `journalctl`, so it is empty in a container. The
  panel's and the agent's own output is in `docker logs kariz-panel` and `docker logs kariz-agent`;
  the tunnels' output is not kept.
- **Network tuning:** the manager's [network tuning](manager.md#network-tuning) (BBR, larger
  buffers, MTU probing) is written to the host's kernel; the image does not run the manager, so
  it applies none of it. Apply the same settings on the host (the `sysctl` values in
  [Network tuning](manager.md#network-tuning); the container uses the host's network stack).
- **Certificates:** the manager's Let's Encrypt setup is not in the image. The panel makes a
  self-signed certificate on the first start: the browser warns, and Safari does not keep the
  sign-in cookie on it. Mount a real certificate and set `cert_file` and `key_file` in
  `panel.toml` ([Your own certificate](panel.md#your-own-certificate)); after it is renewed,
  send the panel `SIGHUP`: `docker kill -s HUP kariz-panel`.
- **One tunnel without the panel:** the image has `kariz` and the example configs, so a
  single tunnel can also be run by hand:
  `docker run --rm --network host -v kariz-tunnels:/etc/kariz kariz kariz run -c /etc/kariz/entry.toml`
  (see [Getting started](getting-started.md)).
