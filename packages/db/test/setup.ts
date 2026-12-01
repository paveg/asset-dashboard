import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach } from "vitest";
import { resetDatabase } from "./reset-database.ts";

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

beforeEach(() => resetDatabase(env.DB));
