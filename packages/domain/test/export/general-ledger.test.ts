import type { GeneralLedger } from "@trebuchet/schema";
import { describe, expect, it } from "vitest";
import { toGeneralLedgerAllCsv } from "../../src/export/general-ledger.ts";
import { simpleRows } from "./export-fixtures.ts";

const ledger = (name: string, over: Partial<GeneralLedger> = {}): GeneralLedger => ({
  kind: "general-ledger",
  from: "2026-01-01",
  to: "2026-12-31",
  account: { accountId: `id-${name}`, code: "1020", name, category: "asset", normalSide: "debit" },
  subAccount: null,
  broughtForward: 500,
  entries: [
    {
      journalId: "j1",
      journalNo: 1,
      date: "2026-02-01",
      lineNo: 1,
      counterpart: "売上高",
      description: "入金",
      debit: 1000,
      credit: 0,
      balance: 1500,
    },
  ],
  totals: { debit: 1000, credit: 0 },
  closing: 1500,
  ...over,
});

describe("toGeneralLedgerAllCsv（帳票/総勘定元帳.csv）", () => {
  it("科目ごとに前期繰越・明細・合計を、勘定科目の列つきで 1 つの CSV にする", () => {
    const rows = simpleRows(toGeneralLedgerAllCsv([ledger("普通預金"), ledger("現金")]));
    expect(rows).toEqual([
      ["勘定科目", "日付", "仕訳番号", "相手科目", "摘要", "借方", "貸方", "残高"],
      ["普通預金", "", "", "前期繰越", "", "", "", "500"],
      ["普通預金", "2026-02-01", "1", "売上高", "入金", "1000", "", "1500"],
      ["普通預金", "", "", "合計", "", "1000", "0", "1500"],
      ["現金", "", "", "前期繰越", "", "", "", "500"],
      ["現金", "2026-02-01", "1", "売上高", "入金", "1000", "", "1500"],
      ["現金", "", "", "合計", "", "1000", "0", "1500"],
    ]);
  });

  it("元帳がなければ見出しだけ", () => {
    expect(simpleRows(toGeneralLedgerAllCsv([]))).toHaveLength(1);
  });
});
