import type { WithholdingSummary } from "@trebuchet/schema";
import { describe, expect, it } from "vitest";
import { toWithholdingCsv } from "../../src/export/withholding.ts";
import { simpleRows } from "./export-fixtures.ts";

const summary: WithholdingSummary = {
  year: 2026,
  partners: [
    {
      partnerId: "p1",
      partnerName: "取引先A",
      paymentCount: 2,
      appliedTotal: 300_000,
      withholdingTotal: 30_630,
      payments: [
        {
          paymentId: "pay1",
          invoiceId: "i1",
          invoiceNo: "20260131-001",
          receivedOn: "2026-02-10",
          applied: 100_000,
          withholdingAmount: 10_210,
        },
        {
          paymentId: "pay2",
          invoiceId: "i2",
          invoiceNo: "20260228-001",
          receivedOn: "2026-03-10",
          applied: 200_000,
          withholdingAmount: 20_420,
        },
      ],
    },
    {
      partnerId: "p2",
      partnerName: "=取引先B,株式会社",
      paymentCount: 1,
      appliedTotal: 50_000,
      withholdingTotal: 5_105,
      payments: [
        {
          paymentId: "pay3",
          invoiceId: "i3",
          invoiceNo: "20260331-001",
          receivedOn: "2026-04-10",
          applied: 50_000,
          withholdingAmount: 5_105,
        },
      ],
    },
  ],
  appliedTotal: 350_000,
  withholdingTotal: 35_735,
};

describe("toWithholdingCsv（源泉徴収.csv）", () => {
  it("1 行 1 入金で、取引先・請求書番号・入金日・消し込み額・源泉徴収税額を出す", () => {
    const [first] = summary.partners;
    if (first === undefined) throw new Error("partner");
    const rows = simpleRows(
      toWithholdingCsv({
        ...summary,
        partners: [first],
        appliedTotal: first.appliedTotal,
        withholdingTotal: first.withholdingTotal,
      }),
    );
    expect(rows).toEqual([
      ["取引先", "請求書番号", "入金日", "消し込みの額", "源泉徴収税額"],
      ["取引先A", "20260131-001", "2026-02-10", "100000", "10210"],
      ["取引先A", "20260228-001", "2026-03-10", "200000", "20420"],
      ["合計", "", "", "300000", "30630"],
    ]);
  });

  it("合計の行は年間の合計。数式の先頭・カンマを含む取引先名は符号化される", () => {
    const text = toWithholdingCsv(summary);
    expect(text).toContain(`"'=取引先B,株式会社"`);
    expect(text.endsWith("合計,,,350000,35735\r\n")).toBe(true);
  });

  it("該当がなければ見出しと合計の行だけ", () => {
    const rows = simpleRows(
      toWithholdingCsv({ year: 2026, partners: [], appliedTotal: 0, withholdingTotal: 0 }),
    );
    expect(rows).toEqual([
      ["取引先", "請求書番号", "入金日", "消し込みの額", "源泉徴収税額"],
      ["合計", "", "", "0", "0"],
    ]);
  });
});
