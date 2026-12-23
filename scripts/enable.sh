#!/usr/bin/env bash
# Builds ~/.local/bin/swarmail and runs its server on 127.0.0.1:18765: as a systemd user service on Linux, or as a
# launchd agent on macOS. scripts/enable-windows.ts does the same on Windows.
set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
[[ "$(id -u)" -ne 0 ]] || {
  echo 'Run as your normal user, without sudo.' >&2
  exit 1
}
BUN="$(command -v bun)" || {
  echo 'bun is not on PATH; install it from https://bun.sh' >&2
  exit 1
}
PORT=18765

# Waits for the server to answer; $1 is the command that shows why it did not.
wait_healthy() {
  for _ in $(seq 1 20); do
    curl -fs -m 2 -o /dev/null "http://127.0.0.1:$PORT/healthz" && return
    sleep 0.5
  done
  curl -fsS -m 2 -o /dev/null "http://127.0.0.1:$PORT/healthz" \
    || {
      echo "Service started but /healthz is not answering; check: $1" >&2
      exit 1
    }
}

enable_systemd() {
  local unit=swarmail.service
  local units="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
  mkdir -p "$units"
  install -m 0644 "$ROOT/systemd/$unit" "$units/$unit"
  systemctl --user daemon-reload
  systemctl --user enable "$unit" >/dev/null
  systemctl --user restart "$unit"
  wait_healthy "systemctl --user status $unit"
  # Linger keeps the user manager, and the server, running after the last login session ends.
  if loginctl enable-linger "$USER" 2>/dev/null; then
    echo 'Linger enabled; the server survives logout.'
  else
    echo "Could not enable linger; run: sudo loginctl enable-linger \"\$USER\"" >&2
  fi
}

enable_launchd() {
  local label=io.github.bompus.swarmail
  local plist="$HOME/Library/LaunchAgents/$label.plist"
  local log="$HOME/Library/Logs/swarmail.log"
  local domain settings
  domain="gui/$(id -u)"
  mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
  # The settings a user added to the installed file stay when it is replaced.
  settings='{}'
  if [[ -f "$plist" ]]; then
    # A damaged file stops here, before its settings are lost. One without the key has none to keep.
    plutil -lint -s "$plist" >&2
    settings="$(plutil -extract EnvironmentVariables json -o - "$plist" 2>/dev/null)" || settings='{}'
  fi
  install -m 0600 "$ROOT/launchd/$label.plist" "$plist.new"
  plutil -insert ProgramArguments.0 -string "$HOME/.local/bin/swarmail" "$plist.new"
  plutil -replace StandardErrorPath -string "$log" "$plist.new"
  plutil -replace EnvironmentVariables -json "$settings" "$plist.new"
  mv "$plist.new" "$plist"
  PORT="$(plutil -extract EnvironmentVariables.SWARMAIL_PORT raw -o - "$plist" 2>/dev/null)" || PORT=18765
  # bootout returns before the old server has exited, and bootstrap fails while the label is still loaded.
  launchctl bootout "$domain/$label" 2>/dev/null || true
  for _ in $(seq 1 40); do
    launchctl print "$domain/$label" >/dev/null 2>&1 || break
    sleep 0.25
  done
  # Another server on the port, such as a `swarmail serve` left running, would answer the health check below.
  if (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then
    echo "Port $PORT is already in use. Stop the program using it (lsof -nP -iTCP:$PORT -sTCP:LISTEN), then rerun this script." >&2
    exit 1
  fi
  { launchctl enable "$domain/$label" && launchctl bootstrap "$domain" "$plist"; } || {
    echo "launchd refused $plist. Run this from a terminal on the Mac's own desktop: an SSH login alone has no $domain." >&2
    exit 1
  }
  wait_healthy "launchctl print $domain/$label, and $log"
  echo 'The server starts at each login and stops at logout.'
}

mkdir -p "$HOME/.local/bin"
"$BUN" "$ROOT/scripts/build.ts"
if [[ "$(uname -s)" == Darwin ]]; then
  enable_launchd
else
  enable_systemd
fi
echo "swarmail enabled on http://127.0.0.1:$PORT (this address needs no token; the README says how to serve other machines)."
