import { createRemoteJWKSet, type JWTVerifyGetKey } from "jose";
import { createApp } from "./app.ts";

const remoteKeysByIssuer = new Map<string, JWTVerifyGetKey>();

export default createApp((issuer) => {
  let keys = remoteKeysByIssuer.get(issuer);
  if (!keys) {
    keys = createRemoteJWKSet(new URL("/cdn-cgi/access/certs", issuer));
    remoteKeysByIssuer.set(issuer, keys);
  }
  return keys;
});
