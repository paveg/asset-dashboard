import { errors, jwtVerify, type JWTVerifyGetKey } from "jose";
import * as v from "valibot";

export type Identity = { kind: "user"; email: string } | { kind: "service"; clientId: string };

const nonEmpty = v.pipe(v.string(), v.minLength(1));

const accessConfigSchema = v.pipe(
  v.object({
    ACCESS_TEAM_DOMAIN: v.pipe(
      v.string(),
      v.url(),
      v.startsWith("https://"),
      v.transform((value) => new URL(value).origin),
    ),
    ACCESS_AUD: nonEmpty,
    INGEST_SERVICE_TOKEN_CLIENT_ID: nonEmpty,
    ACCESS_DEV_BYPASS: v.optional(v.string()),
  }),
  v.transform((env) => ({
    issuer: env.ACCESS_TEAM_DOMAIN,
    audience: env.ACCESS_AUD,
    ingestClientId: env.INGEST_SERVICE_TOKEN_CLIENT_ID,
    devBypass: env.ACCESS_DEV_BYPASS === "true",
  })),
);

export type AccessConfig = v.InferOutput<typeof accessConfigSchema>;

export function parseAccessConfig(env: unknown): AccessConfig {
  return v.parse(accessConfigSchema, env);
}

const identityClaimsSchema = v.union([
  v.pipe(
    v.object({ email: nonEmpty }),
    v.transform(({ email }): Identity => ({ kind: "user", email })),
  ),
  v.pipe(
    v.object({ common_name: nonEmpty }),
    v.transform(({ common_name }): Identity => ({ kind: "service", clientId: common_name })),
  ),
]);

export async function authenticate(
  request: Request,
  config: AccessConfig,
  keys: JWTVerifyGetKey,
): Promise<Identity | null> {
  if (config.devBypass && isLocalhost(request)) {
    return request.headers.get("X-Dev-Identity") === "service"
      ? { kind: "service", clientId: config.ingestClientId }
      : { kind: "user", email: "dev@localhost" };
  }

  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, keys, {
      issuer: config.issuer,
      audience: config.audience,
    });
    const claims = v.safeParse(identityClaimsSchema, payload);
    return claims.success ? claims.output : null;
  } catch (error) {
    if (error instanceof errors.JOSEError) return null;
    throw error;
  }
}

function isLocalhost(request: Request): boolean {
  const { hostname } = new URL(request.url);
  return hostname === "localhost" || hostname === "127.0.0.1";
}
