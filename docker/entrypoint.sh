#!/bin/sh
# Entry point of the Kariz container image.
#
#   panel   Set the panel up on first start and run it. Tunnels run as child processes
#           of the panel (services = "process"): a container has no systemd.
#   agent   Join a panel with a code (KARIZ_JOIN_CODE, or: agent --join CODE) and run
#           the agent. Tunnels run as its child processes, as for the panel.
#   other   Run the command as given: kariz, kariz-panel, sh, ...
set -eu

PANEL_CONFIG=/etc/kariz-panel/panel.toml
PANEL_DATA=/var/lib/kariz-panel
AGENT_CONFIG=/etc/kariz-panel/agent.toml
KARIZ_DIR=/etc/kariz

say() { printf 'kariz: %s\n' "$*" >&2; }
die() { say "$*"; exit 1; }

# A container has no systemd: run the tunnels as child processes (docs/panel.md,
# "A host without systemd").
use_process_mode() {
    if grep -q '^services = ' "$1"; then
        sed -i 's/^services = .*/services = "process"/' "$1"
    else
        printf 'services = "process"\n' >>"$1"
    fi
}

warn_systemd() {
    if grep -q '^services = "systemd"' "$1"; then
        say "warning: $1 says services = \"systemd\", but a container has no systemd."
        say "         Set services = \"process\" in it to run tunnels in this container."
    fi
}

panel() {
    [ $# -eq 0 ] || die "panel takes no arguments (got: $*)"
    mkdir -p /etc/kariz-panel "$PANEL_DATA" "$KARIZ_DIR"
    chmod 700 /etc/kariz-panel "$PANEL_DATA"

    first_start=0
    if [ ! -f "$PANEL_CONFIG" ]; then
        first_start=1
        kariz-panel init -c "$PANEL_CONFIG" --data-dir "$PANEL_DATA" \
            --port "${KARIZ_PANEL_PORT:-28443}" >/dev/null
        use_process_mode "$PANEL_CONFIG"
        # The port agents connect to: KARIZ_AGENT_PORT, or none if that is empty.
        agent_port=${KARIZ_AGENT_PORT-29001}
        if [ -n "$agent_port" ]; then
            sed -i "s|^agent_listen = .*|agent_listen = \"0.0.0.0:$agent_port\"|" "$PANEL_CONFIG"
        else
            sed -i '/^agent_listen = /d' "$PANEL_CONFIG"
        fi
    fi
    warn_systemd "$PANEL_CONFIG"

    host=${KARIZ_HOST:-localhost}
    port=$(sed -n 's/^listen = ".*:\([0-9][0-9]*\)"$/\1/p' "$PANEL_CONFIG" | head -n 1)
    path=$(sed -n 's/^path = "\(.*\)"$/\1/p' "$PANEL_CONFIG" | head -n 1)
    say "panel address: https://$host:$port/$path/"

    if [ "$first_start" = 1 ]; then
        if [ -n "${KARIZ_PANEL_PASSWORD:-}" ]; then
            printf '%s\n' "$KARIZ_PANEL_PASSWORD" |
                kariz-panel reset-password -c "$PANEL_CONFIG" --stdin ||
                die "KARIZ_PANEL_PASSWORD was refused"
            say "the admin password is set (from KARIZ_PANEL_PASSWORD)"
        else
            link=$(kariz-panel login-link -c "$PANEL_CONFIG" --host "$host" 2>/dev/null) || link=""
            if [ -n "$link" ]; then
                say "sign-in link (works once, valid 60 minutes):"
                say "  $link"
            fi
        fi
        say "another link later: kariz-panel login-link -c $PANEL_CONFIG --host $host"
    fi
    exec kariz-panel serve -c "$PANEL_CONFIG"
}

enroll() {
    # The code works once: it writes agent.toml (the panel's address, the link token and
    # the join secret).
    kariz-panel agent -c "$AGENT_CONFIG" --join "$1" --no-run
    use_process_mode "$AGENT_CONFIG"
}

agent() {
    join=""
    while [ $# -gt 0 ]; do
        case "$1" in
            --join)
                [ $# -ge 2 ] || die "--join needs the code the panel shows (Servers, Add server)"
                join=$2
                shift 2
                ;;
            *) die "agent: unknown argument: $1" ;;
        esac
    done
    mkdir -p /etc/kariz-panel "$KARIZ_DIR"
    chmod 700 /etc/kariz-panel

    # Once the agent has an identity (id and key in agent.toml), a restart keeps it: the
    # join code works once, so the command or KARIZ_JOIN_CODE that started the container
    # may still name it. To join with a new code, start without the /etc/kariz-panel volume
    # (the tunnels in /etc/kariz are kept).
    code=${join:-${KARIZ_JOIN_CODE:-}}
    if [ -n "$code" ]; then
        if [ -f "$AGENT_CONFIG" ] && grep -q '^id = ' "$AGENT_CONFIG"; then
            say "already joined (identity in $AGENT_CONFIG): keeping it"
        else
            enroll "$code"
        fi
    fi
    [ -f "$AGENT_CONFIG" ] ||
        die "no join code and no $AGENT_CONFIG yet: pass KARIZ_JOIN_CODE (or: agent --join CODE), as shown in the panel under Servers, Add server"
    warn_systemd "$AGENT_CONFIG"
    exec kariz-panel agent -c "$AGENT_CONFIG"
}

cmd=${1:-panel}
if [ $# -gt 0 ]; then shift; fi
case "$cmd" in
    panel) panel "$@" ;;
    agent) agent "$@" ;;
    *) exec "$cmd" "$@" ;;
esac
