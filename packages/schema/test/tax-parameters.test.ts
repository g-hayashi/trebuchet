import { describe, expect, it } from "vitest";
import { TaxParameterRow, TaxParametersView } from "../src/index.ts";

const row = {
  key: "BLUE_DEDUCTION_MAX",
  effectiveFrom: "2027-01-01",
  effectiveTo: null,
  value: 750_000,
  sourceUrl: "https://www.nta.go.jp/example",
};

describe("TaxParametersView（015）", () => {
  it("正常な値が通る", () => {
    const view = { parameters: [row, { ...row, effectiveTo: "2030-12-31" }] };
    expect(TaxParametersView.safeParse(view).success).toBe(true);
  });

  it("value が負・0・小数、出典が URL でない行を拒む", () => {
    expect(TaxParameterRow.safeParse({ ...row, value: -1 }).success).toBe(false);
    expect(TaxParameterRow.safeParse({ ...row, value: 0 }).success).toBe(false);
    expect(TaxParameterRow.safeParse({ ...row, value: 1.5 }).success).toBe(false);
    expect(TaxParameterRow.safeParse({ ...row, sourceUrl: "not a url" }).success).toBe(false);
    expect(TaxParameterRow.safeParse({ ...row, key: "" }).success).toBe(false);
  });
});
