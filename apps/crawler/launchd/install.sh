#!/bin/sh
# Writes the crawler's LaunchAgent and (re)loads it. Running it again rewrites
# the same file and reloads the same label, so there is only ever one agent.
#
#   LAUNCH_AGENTS_DIR  where the plist goes. When it is not ~/Library/LaunchAgents,
#                      the plist is written but not loaded.
#   LOG_DIR            where launchd appends the output, ~/Library/Logs/asset-dashboard.
set -eu

label=com.asset-dashboard.crawler
crawler_dir=$(cd "$(dirname "$0")/.." && pwd)
default_agents_dir="$HOME/Library/LaunchAgents"
agents_dir=${LAUNCH_AGENTS_DIR:-$default_agents_dir}
log_dir=${LOG_DIR:-$HOME/Library/Logs/asset-dashboard}
plist="$agents_dir/$label.plist"

for tool in node op; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "$tool is not on PATH" >&2
    exit 1
  fi
done
# launchd starts jobs with a bare PATH, so pin the directories of the tools
# found now. node resolves through any version manager shim to the real binary.
node_dir=$(dirname "$(node -p process.execPath)")
op_dir=$(dirname "$(command -v op)")
job_path="$node_dir:$op_dir:/usr/bin:/bin:/usr/sbin:/sbin"

# Escape a value for XML, then for the replacement side of sed.
substitution() {
  printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' -e 's/[\\|&]/\\&/g'
}

mkdir -p "$agents_dir" "$log_dir"
temporary=$(mktemp "$agents_dir/.$label.XXXXXX")
trap 'rm -f "$temporary"' EXIT
sed \
  -e "s|@LABEL@|$(substitution "$label")|g" \
  -e "s|@CRAWLER_DIR@|$(substitution "$crawler_dir")|g" \
  -e "s|@PATH@|$(substitution "$job_path")|g" \
  -e "s|@LOG_DIR@|$(substitution "$log_dir")|g" \
  "$crawler_dir/launchd/crawler.plist.template" >"$temporary"
plutil -lint -s "$temporary"
chmod 644 "$temporary"
mv "$temporary" "$plist"
echo "wrote $plist"

if [ "$agents_dir" = "$default_agents_dir" ]; then
  domain="gui/$(id -u)"
  launchctl bootout "$domain/$label" 2>/dev/null || true
  launchctl bootstrap "$domain" "$plist"
  echo "loaded $label; it runs at 00:30, 07:00, 12:30 and 18:30 local time and logs to $log_dir/crawler.log"
else
  echo "LAUNCH_AGENTS_DIR is not $default_agents_dir, so $label was not loaded"
fi
