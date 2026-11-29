import { type CsvValue, encodeCsv } from "../reports/csv.ts";
import { TAX_CATEGORIES } from "../seed/tax-categories.ts";
import type { Journal, JournalLine, Side, TaxCategoryCode } from "../types.ts";

/** 科目・補助科目・取引先・タグの ID → 名前（呼び出し側がマスタから引く） */
export type FreeeNames = {
  account(id: string): string;
  subAccount(id: string): string | undefined;
  partner(id: string): string | undefined;
  tag(id: string): string | undefined;
};

/**
 * freee の「他社会計ソフト仕訳のインポート」（振替伝票 → インポート）が求める列（この表記・この順）。
 * 1 列目は必須の「[表題行]」で、データの行は「[明細行]」。摘要は貸借共通の 1 列（freee は 1 仕訳に 1 つ）
 */
export const FREEE_IMPORT_COLUMNS: readonly string[] = [
  "[表題行]",
  "日付",
  "伝票番号",
  "決算整理仕訳",
  "借方勘定科目",
  "借方補助科目",
  "借方取引先",
  "借方税区分",
  "借方金額",
  "借方税額",
  "借方メモタグ",
  "貸方勘定科目",
  "貸方補助科目",
  "貸方取引先",
  "貸方税区分",
  "貸方金額",
  "貸方税額",
  "貸方メモタグ",
  "摘要",
];

const DETAIL_ROW = "[明細行]";
/** freee のメモタグの複数登録の区切り（エンタープライズ以外のプランは半角カンマ） */
const TAG_SEPARATOR = ",";
/** メモが空のとき、明細の摘要をつなぐ区切り */
const DESCRIPTION_SEPARATOR = " / ";

/**
 * freee の税区分の表記。区分の表示名（TAX_CATEGORIES）で、軽減税率は全角の括弧の「（軽）」。
 * 取込の FREEE_TAX_PROPOSALS のキー（NFKC 済み、半角の括弧）とは NFKC で一致する（テストで確かめる）。
 * 非課税・不課税は freee の表記を確かめていないので、表示名のまま（freee 側で対応づける）
 */
export function freeeTaxName(code: TaxCategoryCode): string {
  return TAX_CATEGORIES.find((c) => c.code === code)?.name ?? code;
}

/**
 * 仕訳の摘要（freee は 1 仕訳に 1 つ）。メモがあればメモ、なければ明細の摘要の空を除き、重複を除いて
 * 行番号の順に「 / 」でつなぐ。freee の上限は 1,024 文字だが切り詰めない（超える入力はまれ）
 */
function journalDescription(journal: Journal, sorted: readonly JournalLine[]): string {
  if (journal.memo !== null && journal.memo !== "") return journal.memo;
  const descriptions = sorted.flatMap((l) =>
    l.description === null || l.description === "" ? [] : [l.description],
  );
  return [...new Set(descriptions)].join(DESCRIPTION_SEPARATOR);
}

/** 片側の 7 列（勘定科目・補助科目・取引先・税区分・金額・税額・メモタグ）。明細がなければ空欄 */
function sideCells(line: JournalLine | undefined, names: FreeeNames): CsvValue[] {
  if (line === undefined) return ["", "", "", "", "", "", ""];
  return [
    names.account(line.accountId),
    line.subAccountId === null ? "" : names.subAccount(line.subAccountId),
    line.partnerId === null ? "" : names.partner(line.partnerId),
    freeeTaxName(line.taxCategory),
    line.amount,
    line.taxAmount,
    line.tagIds.flatMap((id) => names.tag(id) ?? []).join(TAG_SEPARATOR),
  ];
}

const bySide = (lines: readonly JournalLine[], side: Side) => lines.filter((l) => l.side === side);

/**
 * 有効な仕訳を freee の「他社会計ソフト仕訳のインポート」の CSV にする（016）。
 * 伝票番号は仕訳番号で、同じ伝票番号の行が 1 組の仕訳。仕訳は日付・仕訳番号の順。日付は YYYY/MM/DD。
 * 借方・貸方をそれぞれ行番号の順に並べ、k 番目どうしを 1 行にする。行数が違えば、少ない側は空欄。
 * 取引先は各行に出すが、freee は一番上の行の取引先を全行に適用する（行ごとに取引先が違う仕訳は先頭だけが効く）。
 * 日付も一番上の行のものが使われる（全行に同じ値を置く）。摘要は全行に同じ値（journalDescription）。
 * 決算整理仕訳は、仕訳に決算整理の情報がないので空。税額は明細の taxAmount。
 * 符号化は encodeCsv（BOM 付き UTF-8・CRLF・数式注入の対策。`-` などで始まる文字列には ' が付く）
 */
export function toFreeeJournalCsv(journals: readonly Journal[], names: FreeeNames): string {
  const active = journals
    .filter((j) => j.status === "active")
    .sort((a, b) => (a.date === b.date ? a.journalNo - b.journalNo : a.date < b.date ? -1 : 1));
  const records: CsvValue[][] = [[...FREEE_IMPORT_COLUMNS]];
  for (const journal of active) {
    const sorted = [...journal.lines].sort((a, b) => a.lineNo - b.lineNo);
    const debits = bySide(sorted, "debit");
    const credits = bySide(sorted, "credit");
    const description = journalDescription(journal, sorted);
    const date = journal.date.replaceAll("-", "/");
    for (let k = 0; k < Math.max(debits.length, credits.length); k++) {
      records.push([
        DETAIL_ROW,
        date,
        journal.journalNo,
        "",
        ...sideCells(debits[k], names),
        ...sideCells(credits[k], names),
        description,
      ]);
    }
  }
  return encodeCsv(records);
}
