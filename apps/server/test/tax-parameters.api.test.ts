import { type TempDataDir, useTempDataDir } from "@trebuchet/db/testing";
import { TAX_PARAMETERS } from "@trebuchet/domain";
import { TaxParametersView } from "@trebuchet/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { createTestSession, makeClock, TEST_HOST, TEST_ORIGIN } from "./helpers.ts";

// 015: GET /api/settings/tax-parameters（seed から返す。事業体の DB は読まない）

let tmp: TempDataDir;
beforeEach(() => {
  tmp = useTempDataDir("server-tax-parameters");
});
afterEach(() => tmp.cleanup());

describe("GET /api/settings/tax-parameters", () => {
  it("TaxParametersView の形で、parameters は seed と同じ", async () => {
    const now = "2026-11-28T03:00:00.000Z";
    const session = await createTestSession({ now });
    const headers = { Host: TEST_HOST, Origin: TEST_ORIGIN, Cookie: session.cookie };
    const dated = createApp({ clock: makeClock(now) });

    const res = await dated.request("/api/settings/tax-parameters", { headers });
    expect(res.status).toBe(200);
    const body = TaxParametersView.safeParse(await res.json());
    expect(body.success).toBe(true);
    if (!body.success) return;

    expect(body.data.parameters).toEqual(TAX_PARAMETERS);
  });

  it("認証がなければ 401", async () => {
    const res = await createApp().request("/api/settings/tax-parameters", {
      headers: { Host: TEST_HOST, Origin: TEST_ORIGIN },
    });
    expect(res.status).toBe(401);
  });
});
