import { describe, expect, it } from "vitest";
import { toReceiptsCsv } from "../../src/export/receipts.ts";
import type { ReceiptSearchRow } from "../../src/types.ts";
import {
  fakeSha,
  makeReceiptFileRow,
  makeReceiptLinkRow,
  makeReceiptRow,
} from "../receipt-setup.ts";
import { simpleRows } from "./export-fixtures.ts";

const HEADER = [
  "証憑ID",
  "ファイル名",
  "取引年月日",
  "金額",
  "取引先",
  "区分",
  "受領日時",
  "メモ",
  "仕訳との結びつき",
  "仕訳ID",
  "仕訳番号",
  "削除日時",
  "削除の理由",
  "SHA-256",
];

const row = (over: Partial<ReceiptSearchRow> = {}): ReceiptSearchRow => ({
  receipt: makeReceiptRow({ id: "r1", partnerName: "取引先A", currentSha256: fakeSha(1) }),
  currentFile: makeReceiptFileRow({ receiptId: "r1", originalName: "領収書.jpg" }),
  link: undefined,
  journal: undefined,
  ...over,
});

describe("toReceiptsCsv（証憑.csv）", () => {
  it("1 行 1 証憑。ファイル名・日付・金額・取引先・結びつき（なし）を出す。原本の中身は含まない", () => {
    const rows = simpleRows(toReceiptsCsv([row()]));
    expect(rows[0]).toEqual(HEADER);
    expect(rows[1]).toEqual([
      "r1",
      "領収書.jpg",
      "2026-10-20",
      "1100",
      "取引先A",
      "電子取引",
      "2026-10-31T09:00:00.000Z",
      "",
      "なし",
      "",
      "",
      "",
      "",
      fakeSha(1),
    ]);
  });

  it("仕訳に結びついた証憑は、仕訳 ID・仕訳番号を出す。仕訳が取消なら状態に出る", () => {
    const linked = row({
      link: makeReceiptLinkRow({ receiptId: "r1", journalId: "j1" }),
      journal: { id: "j1", journalNo: 12, date: "2026-10-20", status: "active" },
    });
    const voided = row({
      receipt: makeReceiptRow({ id: "r2", currentSha256: fakeSha(2) }),
      link: makeReceiptLinkRow({ receiptId: "r2", journalId: "j2" }),
      journal: { id: "j2", journalNo: 13, date: "2026-10-21", status: "voided" },
    });
    const rows = simpleRows(toReceiptsCsv([linked, voided]));
    expect(rows[1]?.slice(8, 11)).toEqual(["あり", "j1", "12"]);
    expect(rows[2]?.slice(8, 11)).toEqual(["仕訳が取消", "j2", "13"]);
  });

  it("削除済みの証憑は削除日時と理由を出す。未入力の欄は空", () => {
    const deleted = row({
      receipt: makeReceiptRow({
        id: "r3",
        transactionDate: null,
        amount: null,
        partnerName: null,
        deletedAt: "2026-11-01T00:00:00.000Z",
        deletedReason: "重複",
      }),
    });
    const rows = simpleRows(toReceiptsCsv([deleted]));
    expect(rows[1]?.slice(2, 5)).toEqual(["", "", ""]);
    expect(rows[1]?.slice(11, 13)).toEqual(["2026-11-01T00:00:00.000Z", "重複"]);
  });

  it("ファイル名・取引先・メモのカンマ・改行・数式の先頭は符号化される", () => {
    const text = toReceiptsCsv([
      row({
        receipt: makeReceiptRow({ id: "r1", partnerName: "@取引先", memo: "a,b\r\nc" }),
        currentFile: makeReceiptFileRow({ originalName: "=cmd,1.pdf" }),
      }),
    ]);
    expect(text).toContain(`"'=cmd,1.pdf"`);
    expect(text).toContain(",'@取引先,");
    expect(text).toContain('"a,b\r\nc"');
  });
});
