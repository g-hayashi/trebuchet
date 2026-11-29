import { JOURNAL_SOURCES } from "@trebuchet/schema";
import { describe, expect, it } from "vitest";
import { JOURNAL_SOURCE_LABELS, toJournalsCsv } from "../../src/export/journals.ts";
import { makeJournal, makeLine, NAMES, simpleRows } from "./export-fixtures.ts";

const HEADER = [
  "仕訳ID",
  "仕訳番号",
  "日付",
  "状態",
  "訂正元の仕訳ID",
  "仕訳の摘要",
  "行番号",
  "貸借",
  "勘定科目",
  "補助科目",
  "金額",
  "税区分",
  "税額",
  "取引先",
  "行の摘要",
  "タグ",
  "登録の経路",
];

describe("toJournalsCsv（仕訳.csv）", () => {
  it("見出しだけの CSV（BOM・CRLF）になる", () => {
    const text = toJournalsCsv([], NAMES);
    expect(text).toBe(`﻿${HEADER.join(",")}\r\n`);
  });

  it("1 行 1 明細。貸借・科目・補助科目・税区分の表示名・取引先・タグ・経路を出す", () => {
    const journal = makeJournal({
      id: "j1",
      journalNo: 7,
      date: "2026-03-05",
      memo: "三月分",
      source: "import_freee",
      lines: [
        makeLine({
          id: "l1",
          lineNo: 1,
          side: "debit",
          accountId: "a1",
          subAccountId: "s1",
          amount: 1100,
          taxCategory: "PURCHASE_10",
          taxAmount: 100,
          partnerId: "p1",
          description: "文具",
          tagIds: ["t1", "t2"],
        }),
        makeLine({ id: "l2", lineNo: 2, side: "credit", accountId: "a2", amount: 1100 }),
      ],
    });
    const rows = simpleRows(toJournalsCsv([journal], NAMES));
    expect(rows[0]).toEqual(HEADER);
    expect(rows[1]).toEqual([
      "j1",
      "7",
      "2026-03-05",
      "有効",
      "",
      "三月分",
      "1",
      "借方",
      "科目[a1]",
      "補助[s1]",
      "1100",
      "課対仕入10%",
      "100",
      "取引先[p1]",
      "文具",
      "タグ[t1]、タグ[t2]",
      JOURNAL_SOURCE_LABELS.import_freee,
    ]);
    expect(rows[2]?.slice(0, 11)).toEqual([
      "j1",
      "7",
      "2026-03-05",
      "有効",
      "",
      "三月分",
      "2",
      "貸方",
      "科目[a2]",
      "",
      "1100",
    ]);
    expect(rows).toHaveLength(3);
  });

  it("取消の仕訳と訂正の仕訳も出る（状態と訂正元の仕訳 ID で関係を追える）。日付・仕訳番号の順", () => {
    const original = makeJournal({ id: "orig", journalNo: 1, status: "voided" });
    const correction = makeJournal({
      id: "fix",
      journalNo: 3,
      correctsJournalId: "orig",
    });
    const earlier = makeJournal({ id: "early", journalNo: 2, date: "2026-01-01" });
    const rows = simpleRows(toJournalsCsv([correction, original, earlier], NAMES));
    const body = rows.slice(1);
    const firstRowOf = (id: string) => body.find((r) => r[0] === id);
    expect(body.map((r) => r[0])).toEqual(["early", "early", "orig", "orig", "fix", "fix"]);
    expect(firstRowOf("orig")?.[3]).toBe("取消");
    expect(firstRowOf("orig")?.[4]).toBe("");
    expect(firstRowOf("fix")?.[3]).toBe("有効");
    expect(firstRowOf("fix")?.[4]).toBe("orig");
  });

  it("行は行番号の順に並ぶ", () => {
    const journal = makeJournal({
      lines: [
        makeLine({ id: "l2", lineNo: 2, side: "credit", accountId: "a2" }),
        makeLine({ id: "l1", lineNo: 1, side: "debit", accountId: "a1" }),
      ],
    });
    const rows = simpleRows(toJournalsCsv([journal], NAMES));
    expect(rows.slice(1).map((r) => r[6])).toEqual(["1", "2"]);
  });

  it("カンマ・引用符・改行は引用符で囲み、数式になる先頭の文字には ' を付ける", () => {
    const journal = makeJournal({
      memo: "=SUM(A1)",
      lines: [
        makeLine({ lineNo: 1, side: "debit", description: 'a,b "c"\r\nd' }),
        makeLine({ id: "l2", lineNo: 2, side: "credit", description: "-1", partnerId: "@x" }),
      ],
    });
    const text = toJournalsCsv([journal], NAMES);
    expect(text).toContain(',"a,b ""c""\r\nd",');
    expect(text).toContain("'=SUM(A1)");
    expect(text).toContain(",'-1,");
    // 名前を作る側の値（取引先名）も同じ対策を通る
    const withFormulaPartner = toJournalsCsv([journal], { ...NAMES, partner: () => "@evil" });
    expect(withFormulaPartner).toContain(",'@evil,");
    // 負の金額（数値）には付けない
    const negative = toJournalsCsv([makeJournal({ lines: [makeLine({ amount: -5 })] })], NAMES);
    expect(negative).toContain(",-5,");
  });

  it("登録の経路の表示名は全ての経路にある", () => {
    for (const source of JOURNAL_SOURCES) {
      expect(JOURNAL_SOURCE_LABELS[source]).toBeTruthy();
    }
  });
});
