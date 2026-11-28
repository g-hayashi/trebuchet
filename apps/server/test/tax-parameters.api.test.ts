import { type TempDataDir, useTempDataDir } from "@trebuchet/db/testing";
import { TAX_PARAMETERS } from "@trebuchet/domain";
import { TaxParametersView } from "@trebuchet/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { createTestSession, makeClock, TEST_HOST, TEST_ORIGIN } from "./helpers.ts";

// 015: GET /api/settings/tax-parameters（seed と確認の記録から返す。事業体の DB は読まない）

let tmp: TempDataDir;
beforeEach(() => {
  tmp = useTempDataDir("server-tax-parameters");
});
afterEach(() => tmp.cleanup());

describe("GET /api/settings/tax-parameters", () => {
  it("TaxParametersView の形で、parameters は seed と同じ。2027 年分は確認済み", async () => {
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
    expect(body.data.years.map((y) => y.fiscalYear)).toEqual([
      2020, 2021, 2022, 2023, 2024, 2025, 2026, 2027,
    ]);
    expect(body.data.years.find((y) => y.fiscalYear === 2027)?.status).toBe("reviewed");
    expect(body.data.years.find((y) => y.fiscalYear === 2020)?.status).toBe("unreviewed");
  });

  it("認証がなければ 401", async () => {
    const res = await createApp().request("/api/settings/tax-parameters", {
      headers: { Host: TEST_HOST, Origin: TEST_ORIGIN },
    });
    expect(res.status).toBe(401);
  });
});
