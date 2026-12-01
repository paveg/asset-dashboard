#!/bin/sh
# Unloads the crawler's LaunchAgent and removes its plist. Safe to run when it
# is not installed. Logs and the saved MoneyForward session stay.
set -eu

label=com.asset-dashboard.crawler
default_agents_dir="$HOME/Library/LaunchAgents"
agents_dir=${LAUNCH_AGENTS_DIR:-$default_agents_dir}
plist="$agents_dir/$label.plist"

if [ "$agents_dir" = "$default_agents_dir" ]; then
  launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
fi
rm -f "$plist"
echo "removed $plist"
