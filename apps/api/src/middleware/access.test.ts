import { afterEach, expect, it, vi } from "vitest";

import { buildApp } from "../app.js";

const api = "a".repeat(40);
const operator = "o".repeat(40);
afterEach(() => {
  vi.unstubAllEnvs();
});

it("separates API and approval access, rejects query credentials and keeps probes open", async () => {
  vi.stubEnv("AEGIS_API_TOKEN", api);
  const app = await buildApp({ approvalToken: operator });
  const get = async (url: string, token: string): Promise<number> =>
    (await app.inject({ url, headers: { authorization: "Bearer " + token } })).statusCode;
  try {
    expect((await app.inject("/ready")).statusCode).toBe(200);
    expect((await app.inject("/health")).statusCode).toBe(200);
    expect((await app.inject("/runs?token=" + api)).statusCode).toBe(401);
    expect(await get("/runs", api)).toBe(200);
    expect(await get("/runs", operator)).toBe(401);
    expect(await get("/security/approvals", api)).toBe(401);
    expect(await get("/security/approvals", operator)).toBe(200);
    expect(
      (await app.inject({ method: "POST", url: "/runs", payload: { goal: "unauthenticated" } }))
        .statusCode,
    ).toBe(401);
  } finally {
    await app.close();
  }
});

it.each(["", "short", operator])(
  "fails closed for invalid or reused credentials",
  async (value) => {
    vi.stubEnv("AEGIS_API_TOKEN", value);
    await expect(buildApp({ approvalToken: operator })).rejects.toThrow("AEGIS_API_TOKEN");
  },
);
