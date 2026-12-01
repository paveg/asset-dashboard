import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { resetDatabase } from "@asset-dashboard/db/test/reset-database";
import { beforeEach } from "vitest";

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

beforeEach(() => resetDatabase(env.DB));
