import { TaxYearCoverage } from "@trebuchet/schema";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { taxParameterCoverage } from "../../src/blue-return/tax-parameters.ts";
import {
  FIRST_FISCAL_YEAR,
  TAX_PARAMETER_REVIEWS,
  type TaxParameterReview,
} from "../../src/seed/tax-parameter-reviews.ts";

describe("TAX_PARAMETER_REVIEWS（015）", () => {
  it("年分は昇順で重複しない", () => {
    const years = TAX_PARAMETER_REVIEWS.map((r) => r.fiscalYear);
    expect(years).toEqual([...new Set(years)].sort((a, b) => a - b));
  });
  it("reviewedOn は日付の形で、note は空でない", () => {
    for (const r of TAX_PARAMETER_REVIEWS) {
      expect(r.reviewedOn, String(r.fiscalYear)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(r.note.length).toBeGreaterThan(0);
    }
  });
  it("2024〜2027 がある。最古の年分は FIRST_FISCAL_YEAR 以後", () => {
    const years = TAX_PARAMETER_REVIEWS.map((r) => r.fiscalYear);
    for (const y of [2024, 2025, 2026, 2027]) expect(years).toContain(y);
    expect(Math.min(...years)).toBeGreaterThanOrEqual(FIRST_FISCAL_YEAR);
  });
});

describe("taxParameterCoverage（015）", () => {
  it("today 2026-11-28: 2020〜2027。2024〜2027 だけ確認済み", () => {
    const years = taxParameterCoverage(TAX_PARAMETER_REVIEWS, "2026-11-28");
    expect(years.map((y) => y.fiscalYear)).toEqual([
      2020, 2021, 2022, 2023, 2024, 2025, 2026, 2027,
    ]);
    for (const y of years) {
      if (y.fiscalYear >= 2024) {
        expect(y.status, String(y.fiscalYear)).toBe("reviewed");
        expect(y.reviewedOn).toBe("2026-11-28");
        expect(y.note).not.toBeNull();
      } else {
        expect(y).toEqual({
          fiscalYear: y.fiscalYear,
          status: "unreviewed",
          reviewedOn: null,
          note: null,
        });
      }
    }
  });

  it("today 2030-06-01: 2031 まで出て、2028〜2031 は未確認", () => {
    const years = taxParameterCoverage(TAX_PARAMETER_REVIEWS, "2030-06-01");
    expect(years.at(-1)?.fiscalYear).toBe(2031);
    expect(years.filter((y) => y.fiscalYear >= 2028).map((y) => y.status)).toEqual([
      "unreviewed",
      "unreviewed",
      "unreviewed",
      "unreviewed",
    ]);
    expect(years.find((y) => y.fiscalYear === 2027)?.status).toBe("reviewed");
  });

  it("結果は schema の TaxYearCoverage に通る", () => {
    for (const y of taxParameterCoverage(TAX_PARAMETER_REVIEWS, "2026-11-28")) {
      expect(TaxYearCoverage.safeParse(y).success).toBe(true);
    }
  });

  it("性質: 任意の today で年分は連続・昇順・重複なし、確認済みの集合は記録の集合と一致する", () => {
    const reviewsArb = fc.uniqueArray(fc.integer({ min: 2020, max: 2100 }), { maxLength: 10 });
    // fast-check 4 の fc.date は min・max を付けても Invalid Date を作るので、noInvalidDate で止める
    const dayArb = fc
      .date({
        min: new Date("2020-01-01T00:00:00Z"),
        max: new Date("2100-12-31T00:00:00Z"),
        noInvalidDate: true,
      })
      .map((d) => d.toISOString().slice(0, 10));
    fc.assert(
      fc.property(reviewsArb, dayArb, (reviewYears, today) => {
        const reviews: TaxParameterReview[] = reviewYears
          .sort((a, b) => a - b)
          .map((fiscalYear) => ({ fiscalYear, reviewedOn: "2026-11-28", note: "n" }));
        const years = taxParameterCoverage(reviews, today);
        const nums = years.map((y) => y.fiscalYear);
        expect(nums[0]).toBe(FIRST_FISCAL_YEAR);
        for (let i = 1; i < nums.length; i++) expect(nums[i]).toBe((nums[i - 1] ?? 0) + 1);
        const maxReviewed = Math.max(0, ...reviewYears);
        expect(nums.at(-1)).toBe(Math.max(maxReviewed, Number(today.slice(0, 4)) + 1));
        const reviewed = years.filter((y) => y.status === "reviewed").map((y) => y.fiscalYear);
        expect(reviewed).toEqual([...reviewYears].sort((a, b) => a - b));
      }),
    );
  });
});
