import { describe, expect, it } from "vitest";
import { readSettings } from "../src/moneyforward/source.ts";

const login = { MF_EMAIL: "user@example.com", MF_PASSWORD: "secret" };

describe("readSettings", () => {
  it("reads MoneyForward itself unless both origins are set", () => {
    expect(readSettings(login).origins).toEqual({
      me: "https://moneyforward.com",
      id: "https://id.moneyforward.com",
    });
  });

  it("takes a fake MoneyForward on localhost", () => {
    expect(
      readSettings({
        ...login,
        MF_ME_ORIGIN: "http://localhost:4100",
        MF_ID_ORIGIN: "http://localhost:4101/",
      }).origins,
    ).toEqual({ me: "http://localhost:4100", id: "http://localhost:4101" });
  });

  it.each([
    ["another host", { MF_ME_ORIGIN: "https://evil.example", MF_ID_ORIGIN: "http://localhost:1" }],
    [
      "https on localhost",
      { MF_ME_ORIGIN: "https://localhost:1", MF_ID_ORIGIN: "http://localhost:2" },
    ],
    ["a path", { MF_ME_ORIGIN: "http://localhost:1/me", MF_ID_ORIGIN: "http://localhost:2" }],
    ["one origin alone", { MF_ME_ORIGIN: "http://localhost:1" }],
  ])("refuses %s", (_, origins) => {
    expect(() => readSettings({ ...login, ...origins })).toThrow(/MF_ME_ORIGIN/);
  });
});
