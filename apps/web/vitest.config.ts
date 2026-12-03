import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Found through the db package, so the path holds in Stryker's sandbox copy too.
const migrations = fileURLToPath(
  new URL("../migrations", import.meta.resolve("@asset-dashboard/db")),
);

export default defineConfig(async () => ({
  plugins: [
    cloudflareTest({
      miniflare: {
        compatibilityDate: "2026-11-01",
        d1Databases: ["DB"],
        serviceBindings: {
          ASSETS: () => new Response('<!doctype html><div id="root"></div>'),
        },
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations(migrations),
        },
      },
    }),
  ],
  test: { setupFiles: ["./test/setup.ts"] },
}));
