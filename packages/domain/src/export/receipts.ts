import type { ReceiptCategory } from "@trebuchet/schema";
import { type CsvValue, encodeCsv } from "../reports/csv.ts";
import type { ReceiptSearchRow } from "../types.ts";

const CATEGORY_LABELS: Record<ReceiptCategory, string> = {
  paper_scan: "紙を撮影",
  electronic: "電子取引",
};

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

/** 結びつきの状態。有効な結びつきがなければ「なし」、結びつけた仕訳が取消なら「仕訳が取消」 */
function linkLabel(row: ReceiptSearchRow): string {
  if (row.link === undefined || row.link.unlinkedAt !== null) return "なし";
  return row.journal?.status === "voided" ? "仕訳が取消" : "あり";
}

/**
 * 証憑の一覧を 1 行 1 証憑の CSV にする（016 の `証憑.csv`）。ファイルの中身（原本）は含めない。
 * 並びは渡された順。結びついた仕訳は有効な結びつきのものだけ
 */
export function toReceiptsCsv(rows: readonly ReceiptSearchRow[]): string {
  const records: CsvValue[][] = [HEADER];
  for (const row of rows) {
    const { receipt, currentFile } = row;
    const linked = row.link !== undefined && row.link.unlinkedAt === null;
    records.push([
      receipt.id,
      currentFile.originalName,
      receipt.transactionDate,
      receipt.amount,
      receipt.partnerName,
      CATEGORY_LABELS[receipt.category],
      receipt.receivedAt,
      receipt.memo,
      linkLabel(row),
      linked ? row.link?.journalId : "",
      linked ? row.journal?.journalNo : "",
      receipt.deletedAt,
      receipt.deletedReason,
      receipt.currentSha256,
    ]);
  }
  return encodeCsv(records);
}
