import type { JWTVerifyGetKey } from "jose";
import { createApp, type Bindings } from "../../src/worker/app.ts";

// The dashboard's worker for the crawler's end-to-end test
// (apps/crawler/test/e2e): the same app, with today pinned by the request's
// X-E2E-Now header. Access is bypassed for localhost (wrangler.jsonc), so no
// key is ever fetched.
const noKeys: JWTVerifyGetKey = () => {
  throw new Error("e2e: Access keys are not used");
};

export default {
  fetch(request: Request, env: Bindings, context: ExecutionContext) {
    const pinned = request.headers.get("X-E2E-Now");
    const app = createApp(
      () => noKeys,
      () => (pinned ? new Date(pinned) : new Date()),
    );
    return app.fetch(request, env, context);
  },
} satisfies ExportedHandler<Bindings>;
