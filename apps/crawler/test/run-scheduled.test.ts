import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const script = new URL("../launchd/run-scheduled.sh", import.meta.url).pathname;

// `date` is the real date pinned to FAKE_EPOCH, and `op` only echoes, so the
// script runs as launchd would start it without crawling anything.
const bin = mkdtempSync(join(tmpdir(), "run-scheduled-"));
const stub = (name: string, body: string) => {
  writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
  chmodSync(join(bin, name), 0o755);
};
stub(
  "date",
  'if /bin/date --version >/dev/null 2>&1; then exec /bin/date -d "@$FAKE_EPOCH" "$@"; else exec /bin/date -r "$FAKE_EPOCH" "$@"; fi',
);
stub("op", 'echo "op $*"');
afterAll(() => rmSync(bin, { recursive: true, force: true }));

// time is HH:MM in JST.
const runAtJst = (time: string) =>
  execFileSync(script, {
    encoding: "utf8",
    env: {
      PATH: `${bin}:/usr/bin:/bin`,
      // UTC on the machine, so the script has to ask for JST itself.
      TZ: "UTC",
      FAKE_EPOCH: String(Date.parse(`2026-01-15T${time}:00+09:00`) / 1000),
      OP_SERVICE_ACCOUNT_TOKEN: "test",
    },
  });

describe("run-scheduled.sh", () => {
  it.each(["00:59", "06:00"])("crawls at %s JST", (time) => {
    const output = runAtJst(time);
    expect(output).toMatch(/ start\n/);
    expect(output).toMatch(/^op run .* --source moneyforward$/m);
  });

  it.each(["01:00", "05:59"])("skips during MoneyForward's downtime at %s JST", (time) => {
    const output = runAtJst(time);
    expect(output).toMatch(/^\S+ skipped: moneyforward downtime\n$/);
  });
});
