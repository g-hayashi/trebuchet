import { describe, expect, it } from "vitest";
import { TaxParameterRow, TaxParametersView, TaxYearCoverage } from "../src/index.ts";

const row = {
  key: "BLUE_DEDUCTION_MAX",
  effectiveFrom: "2027-01-01",
  effectiveTo: null,
  value: 750_000,
  sourceUrl: "https://www.nta.go.jp/example",
};

describe("TaxParametersView（015）", () => {
  it("正常な値が通る", () => {
    const view = {
      years: [
        { fiscalYear: 2026, status: "reviewed", reviewedOn: "2026-11-28", note: "確かめた" },
        { fiscalYear: 2020, status: "unreviewed", reviewedOn: null, note: null },
      ],
      parameters: [row, { ...row, effectiveTo: "2030-12-31" }],
    };
    expect(TaxParametersView.safeParse(view).success).toBe(true);
  });

  it("status が範囲外の年分を拒む", () => {
    const bad = { fiscalYear: 2026, status: "done", reviewedOn: null, note: null };
    expect(TaxYearCoverage.safeParse(bad).success).toBe(false);
  });

  it("存在しない日付の確認日を拒む", () => {
    const bad = { fiscalYear: 2026, status: "reviewed", reviewedOn: "2026-02-30", note: "x" };
    expect(TaxYearCoverage.safeParse(bad).success).toBe(false);
  });

  it("value が負・0・小数、出典が URL でない行を拒む", () => {
    expect(TaxParameterRow.safeParse({ ...row, value: -1 }).success).toBe(false);
    expect(TaxParameterRow.safeParse({ ...row, value: 0 }).success).toBe(false);
    expect(TaxParameterRow.safeParse({ ...row, value: 1.5 }).success).toBe(false);
    expect(TaxParameterRow.safeParse({ ...row, sourceUrl: "not a url" }).success).toBe(false);
    expect(TaxParameterRow.safeParse({ ...row, key: "" }).success).toBe(false);
  });
});
