import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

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
          TEST_MIGRATIONS: await readD1Migrations("../../packages/db/migrations"),
        },
      },
    }),
  ],
  test: { setupFiles: ["./test/setup.ts"] },
}));
