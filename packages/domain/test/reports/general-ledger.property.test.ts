import { describe, expect, it } from "vitest";
import { buildGeneralLedger, buildGeneralLedgers } from "../../src/reports/general-ledger.ts";
import { accountSetArb, balancedOpeningArb, dateInPeriodArb, fc } from "../arbitraries.ts";
import { PERIOD_2026, postedLinesArb } from "./generators.ts";

// 016: 全科目の元帳を 1 回の走査で組み立てる `buildGeneralLedgers` は、科目ごとの `buildGeneralLedger` と同じ結果になる
describe("総勘定元帳を全科目まとめて組み立てる（016）", () => {
  it("任意の期首残高・仕訳（取消を含む）・範囲で、科目ごとの buildGeneralLedger と同じ", () => {
    fc.assert(
      fc.property(
        accountSetArb.chain((accounts) =>
          fc.tuple(
            fc.constant(accounts),
            balancedOpeningArb(accounts),
            postedLinesArb(accounts, PERIOD_2026, { maxLength: 30 }),
            fc.tuple(dateInPeriodArb(PERIOD_2026), dateInPeriodArb(PERIOD_2026)),
          ),
        ),
        ([accounts, opening, lines, dates]) => {
          const [from, to] = [...dates].sort() as [string, string];
          const input = { accounts, opening, lines, periodStart: PERIOD_2026.startDate, from, to };
          const accountIds = accounts.map((a) => a.id);
          expect(buildGeneralLedgers({ ...input, accountIds })).toEqual(
            accountIds.map((accountId) =>
              buildGeneralLedger({ ...input, accountId, subAccount: null }),
            ),
          );
        },
      ),
    );
  });

  it("科目がなければ例外（buildGeneralLedger と同じ）", () => {
    const input = {
      accounts: [],
      opening: [],
      lines: [],
      periodStart: "2026-01-01",
      from: "2026-01-01",
      to: "2026-12-31",
    };
    expect(() => buildGeneralLedgers({ ...input, accountIds: ["x"] })).toThrow();
  });
});
