# syntax=docker/dockerfile:1
#
# Kariz in a container: the tunnel core (`kariz`) and the web panel (`kariz-panel`) in one
# image, built from this source tree. Run it as `panel` (the default) or as `agent`; see
# docs/docker.md. Both binaries are static (musl), like the release archives.

# ---- the panel's web app, embedded into kariz-panel ----
FROM node:22-alpine AS web
WORKDIR /src/panel/web
COPY panel/web/package.json panel/web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY panel/web/ ./
RUN npm run build

# ---- kariz and kariz-panel ----
FROM rust:1-alpine AS build
RUN apk add --no-cache build-base perl
# C code (SQLite, ring, mimalloc) for the oldest x86_64 CPUs, as in release.yml.
ENV CFLAGS_x86_64_unknown_linux_musl="-march=x86-64 -mtune=generic"
WORKDIR /src
COPY Cargo.toml Cargo.lock LICENSE ./
COPY src ./src
COPY scripts/kariz.sh ./scripts/kariz.sh
COPY panel/Cargo.toml panel/build.rs ./panel/
COPY panel/src ./panel/src
COPY --from=web /src/panel/web/dist ./panel/web/dist
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/target \
    cargo build --release --locked -p kariz -p kariz-panel && \
    mkdir -p /out && \
    cp target/release/kariz target/release/kariz-panel /out/

# ---- runtime ----
FROM alpine:3.22
LABEL org.opencontainers.image.title="Kariz" \
      org.opencontainers.image.description="Kariz tunnel core and web panel" \
      org.opencontainers.image.source="https://github.com/Erfan-XRay/Kariz" \
      org.opencontainers.image.licenses="LicenseRef-Kariz-1.0"
# iproute2: `ip` (private GRE and VXLAN links); iptables: paqet's firewall rules;
# iputils: `ping` (path MTU).
RUN apk add --no-cache ca-certificates iproute2 iptables iputils
COPY --from=build /out/kariz /out/kariz-panel /usr/local/bin/
COPY docker/entrypoint.sh /usr/local/bin/kariz-entrypoint
COPY configs /usr/share/kariz/configs
RUN chmod 0755 /usr/local/bin/kariz-entrypoint
# Defaults for the first start of `panel`; settings already written are kept.
ENV KARIZ_PANEL_PORT=28443 \
    KARIZ_AGENT_PORT=29001
VOLUME ["/etc/kariz-panel", "/var/lib/kariz-panel", "/etc/kariz"]
# The panel, the agents' port (TCP and UDP) and the next port (wss, quic).
EXPOSE 28443/tcp 29001/tcp 29001/udp 29002/tcp 29002/udp
ENTRYPOINT ["/usr/local/bin/kariz-entrypoint"]
CMD ["panel"]
