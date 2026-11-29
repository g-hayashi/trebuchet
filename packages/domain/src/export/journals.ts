import type { JournalSource } from "@trebuchet/schema";
import { type CsvValue, encodeCsv } from "../reports/csv.ts";
import { TAX_CATEGORIES } from "../seed/tax-categories.ts";
import type { Journal, JournalLine, TaxCategoryCode } from "../types.ts";
import type { FreeeNames } from "./freee.ts";

/** 科目・補助科目・取引先・タグの ID → 名前（呼び出し側がマスタから引く。FreeeNames にタグを足したもの） */
export type JournalNames = FreeeNames & { tag(id: string): string | undefined };

/** 登録の経路の表示名 */
export const JOURNAL_SOURCE_LABELS: Record<JournalSource, string> = {
  manual: "手入力",
  import_freee: "freee 取込",
  invoice: "請求書の発行",
  payment: "入金の消し込み",
  recurring: "定期仕訳",
  statement: "明細の承認",
};

const TAX_NAMES: ReadonlyMap<TaxCategoryCode, string> = new Map(
  TAX_CATEGORIES.map((c) => [c.code, c.name]),
);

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
] as const;

const TAG_SEPARATOR = "、";

function lineRecord(journal: Journal, line: JournalLine, names: JournalNames): CsvValue[] {
  return [
    journal.id,
    journal.journalNo,
    journal.date,
    journal.status === "active" ? "有効" : "取消",
    journal.correctsJournalId,
    journal.memo,
    line.lineNo,
    line.side === "debit" ? "借方" : "貸方",
    names.account(line.accountId),
    line.subAccountId === null ? "" : names.subAccount(line.subAccountId),
    line.amount,
    TAX_NAMES.get(line.taxCategory) ?? line.taxCategory,
    line.taxAmount,
    line.partnerId === null ? "" : names.partner(line.partnerId),
    line.description,
    line.tagIds.map((id) => names.tag(id) ?? id).join(TAG_SEPARATOR),
    JOURNAL_SOURCE_LABELS[journal.source],
  ];
}

/**
 * 仕訳を 1 行 1 明細の CSV にする（016 の `仕訳.csv`）。取消の仕訳も含め、状態（有効・取消）と
 * 訂正元の仕訳 ID で訂正・取消の関係を追えるようにする。仕訳は日付・仕訳番号の順、明細は行番号の順。
 * 符号化は encodeCsv（BOM・CRLF・数式注入の対策）
 */
export function toJournalsCsv(journals: readonly Journal[], names: JournalNames): string {
  const sorted = [...journals].sort((a, b) =>
    a.date === b.date ? a.journalNo - b.journalNo : a.date < b.date ? -1 : 1,
  );
  const records: CsvValue[][] = [[...HEADER]];
  for (const journal of sorted) {
    for (const line of [...journal.lines].sort((a, b) => a.lineNo - b.lineNo)) {
      records.push(lineRecord(journal, line, names));
    }
  }
  return encodeCsv(records);
}
