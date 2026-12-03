import { createServer } from "node:http";
import { chromium } from "playwright";
import { expect, it } from "vitest";
import { launchOptions } from "../../src/moneyforward/browser.ts";

// Pointed at a fake MoneyForward on localhost, the crawler's Chromium must
// resolve no other host. twin.localhost is a name Chromium would otherwise
// resolve to this machine without asking DNS, so the check itself never
// leaves the machine.
it("the browser for a local MoneyForward resolves localhost and nothing else", async () => {
  const server = createServer((_, response) => response.end("twin"));
  await new Promise<void>((resolve) => server.listen(0, "localhost", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  const origin = `http://localhost:${address.port}`;
  const browser = await chromium.launch(launchOptions({ me: origin, id: origin }, false));
  try {
    const page = await browser.newPage();
    expect((await page.goto(origin))?.ok()).toBe(true);
    await expect(page.goto(`http://twin.localhost:${address.port}`)).rejects.toThrow(
      "net::ERR_NAME_NOT_RESOLVED",
    );
  } finally {
    await browser.close();
    server.closeAllConnections();
    server.close();
  }
});
