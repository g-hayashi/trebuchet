import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { blueDeduction, blueDeductionCap } from "../../src/blue-return/deduction.ts";
import { TAX_PARAMETERS } from "../../src/seed/tax-parameters.ts";

const DATE = "2025-12-31";
const MAX = 650_000;
const STANDARD = 550_000;
const BASIC = 100_000;

const answersFromBits = (bits: number) => ({
  doubleEntry: (bits & 1) !== 0,
  statementsAttached: (bits & 2) !== 0,
  filedOnTime: (bits & 4) !== 0,
  eTax: (bits & 8) !== 0,
  electronicBooks: (bits & 16) !== 0,
});

describe("blueDeductionCap（R9）", () => {
  it("回答なし（undefined / null）は undefined", () => {
    expect(blueDeductionCap(undefined, DATE, TAX_PARAMETERS)).toBeUndefined();
    expect(blueDeductionCap(null, DATE, TAX_PARAMETERS)).toBeUndefined();
  });

  it("回答の組み合わせ5ビットの全32通りで tier・上限額・unmet が決まる", () => {
    for (let bits = 0; bits < 32; bits++) {
      const a = answersFromBits(bits);
      const result = blueDeductionCap(a, DATE, TAX_PARAMETERS);
      expect(result, `bits=${bits}`).toBeDefined();
      const first3 = a.doubleEntry && a.statementsAttached && a.filedOnTime;
      const either = a.eTax || a.electronicBooks;
      const tier = first3 && either ? "max" : first3 ? "standard" : "basic";
      expect(result?.tier, `bits=${bits}`).toBe(tier);
      expect(result?.cap, `bits=${bits}`).toBe(
        tier === "max" ? MAX : tier === "standard" ? STANDARD : BASIC,
      );
      // unmet は最上位（max）に足りない要件の数: 前の3つの偽の数 + (e-Tax も電子帳簿も偽なら 1)
      const expectedCount =
        [a.doubleEntry, a.statementsAttached, a.filedOnTime].filter((v) => !v).length +
        (either ? 0 : 1);
      expect(result?.unmet, `bits=${bits}`).toHaveLength(expectedCount);
      expect(new Set(result?.unmet).size, `bits=${bits}`).toBe(expectedCount);
      if (tier === "max") expect(result?.unmet).toEqual([]);
      for (const u of result?.unmet ?? []) expect(u.length).toBeGreaterThan(0);
    }
  });

  it("DeductionAnswers（fiscalYear・updatedAt つき）も受け取れる", () => {
    const answers = {
      fiscalYear: 2025,
      updatedAt: "2026-01-01T00:00:00.000Z",
      ...answersFromBits(31),
    };
    expect(blueDeductionCap(answers, DATE, TAX_PARAMETERS)?.tier).toBe("max");
  });

  it("税制の値がなければエラー", () => {
    expect(() => blueDeductionCap(answersFromBits(31), DATE, [])).toThrow();
  });
});

describe("blueDeductionCap（令和9年分以後。令和8年法律第12号）", () => {
  const DATE_2027 = "2027-12-31";

  it("回答の組み合わせ5ビットの全32通りで、75万・65万・10万の区分と unmet が決まる", () => {
    for (let bits = 0; bits < 32; bits++) {
      const a = answersFromBits(bits);
      const result = blueDeductionCap(a, DATE_2027, TAX_PARAMETERS);
      const first3 = a.doubleEntry && a.statementsAttached && a.filedOnTime;
      // 65万は e-Tax が必須（優良な電子帳簿は e-Tax の代わりにならない）。75万はさらに電子帳簿
      const tier =
        first3 && a.eTax && a.electronicBooks ? "max" : first3 && a.eTax ? "standard" : "basic";
      expect(result?.tier, `bits=${bits}`).toBe(tier);
      expect(result?.cap, `bits=${bits}`).toBe(
        tier === "max" ? 750_000 : tier === "standard" ? 650_000 : 100_000,
      );
      const expectedCount = [
        a.doubleEntry,
        a.statementsAttached,
        a.filedOnTime,
        a.eTax,
        a.electronicBooks,
      ].filter((v) => !v).length;
      expect(result?.unmet, `bits=${bits}`).toHaveLength(expectedCount);
      expect(new Set(result?.unmet).size, `bits=${bits}`).toBe(expectedCount);
    }
  });

  // 国税庁のチラシの表（複式簿記・添付・期限内を満たす前提）を、実装と同じ式に頼らず固定する
  const first3 = { doubleEntry: true, statementsAttached: true, filedOnTime: true };
  it.each([
    ["e-Tax と優良な電子帳簿", { eTax: true, electronicBooks: true }, "max", 750_000],
    ["e-Tax だけ", { eTax: true, electronicBooks: false }, "standard", 650_000],
    ["優良な電子帳簿だけ（書面）", { eTax: false, electronicBooks: true }, "basic", 100_000],
    ["どちらもない（書面）", { eTax: false, electronicBooks: false }, "basic", 100_000],
  ] as const)("%s → %s %d円", (_label, electronic, tier, cap) => {
    expect(blueDeductionCap({ ...first3, ...electronic }, DATE_2027, TAX_PARAMETERS)).toMatchObject(
      { tier, cap },
    );
  });

  it.each(["doubleEntry", "statementsAttached", "filedOnTime"] as const)(
    "%s を満たさなければ、e-Tax と電子帳簿があっても10万",
    (missing) => {
      const a = { ...first3, eTax: true, electronicBooks: true, [missing]: false };
      expect(blueDeductionCap(a, DATE_2027, TAX_PARAMETERS)).toMatchObject({
        tier: "basic",
        cap: 100_000,
      });
    },
  );

  it("書面の申告は、優良な電子帳簿があっても10万（55万の区分はない）", () => {
    const paper = { ...answersFromBits(7), electronicBooks: true };
    expect(blueDeductionCap(paper, DATE_2027, TAX_PARAMETERS)).toMatchObject({
      tier: "basic",
      cap: 100_000,
    });
    expect(blueDeductionCap(answersFromBits(7), DATE_2027, TAX_PARAMETERS)?.cap).toBe(100_000);
  });

  it("令和8年分（2026-12-31）までは今までの規則と値のまま", () => {
    const paper = { ...answersFromBits(7), electronicBooks: true };
    expect(blueDeductionCap(paper, "2026-12-31", TAX_PARAMETERS)).toMatchObject({
      tier: "max",
      cap: 650_000,
    });
    expect(blueDeductionCap(answersFromBits(7), "2026-12-31", TAX_PARAMETERS)?.cap).toBe(550_000);
    expect(blueDeductionCap(answersFromBits(31), "2026-12-31", TAX_PARAMETERS)?.cap).toBe(650_000);
  });
});

describe("blueDeduction（INV-22）", () => {
  it("0 ≤ 控除額 ≤ 上限額、かつ = min(上限額, max(0, 欄43))", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 5_000_000 }),
        fc.integer({ min: -5_000_000, max: 20_000_000 }),
        (cap, income) => {
          const d = blueDeduction(cap, income);
          expect(d).toBeGreaterThanOrEqual(0);
          expect(d).toBeLessThanOrEqual(cap);
          expect(d).toBe(Math.min(cap, Math.max(0, income)));
          expect(Number.isInteger(d)).toBe(true);
          expect(Object.is(d, -0)).toBe(false);
        },
      ),
    );
  });

  it("境界: 欄43 が負なら 0、上限ちょうどなら上限", () => {
    expect(blueDeduction(MAX, -1)).toBe(0);
    expect(blueDeduction(MAX, 0)).toBe(0);
    expect(blueDeduction(MAX, MAX)).toBe(MAX);
    expect(blueDeduction(MAX, MAX - 1)).toBe(MAX - 1);
    expect(blueDeduction(MAX, MAX + 1)).toBe(MAX);
  });
});
