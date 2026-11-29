import { JOURNAL_COLUMN_NAMES, JOURNAL_COLUMNS } from "../import/freee/columns.ts";
import { type CsvValue, encodeCsv } from "../reports/csv.ts";
import { FREEE_TAX_PROPOSALS } from "../seed/freee-aliases.ts";
import { TAX_CATEGORIES } from "../seed/tax-categories.ts";
import type { Journal, JournalLine, Side, TaxCategoryCode } from "../types.ts";

/** 科目・補助科目・取引先の ID → 名前（呼び出し側がマスタから引く） */
export type FreeeNames = {
  account(id: string): string;
  subAccount(id: string): string | undefined;
  partner(id: string): string | undefined;
};

/**
 * 区分 → freee の税区分の名前（FREEE_TAX_PROPOSALS の逆引き）。1 区分に名前が複数あれば、表の先の名前。
 * 逆引きがない区分（非課税・不課税）は、この区分の表示名（TAX_CATEGORIES）にする
 */
const FREEE_TAX_NAMES: ReadonlyMap<TaxCategoryCode, string> = (() => {
  const names = new Map<TaxCategoryCode, string>();
  for (const [name, code] of Object.entries(FREEE_TAX_PROPOSALS)) {
    if (!names.has(code)) names.set(code, name);
  }
  for (const { code, name } of TAX_CATEGORIES) {
    if (!names.has(code)) names.set(code, name);
  }
  return names;
})();

/**
 * freee の税区分の列に出す名前。逆引きがない区分の表示名は取込で読める（税区分が空だと取込不可）が、
 * 取込の初期案にはないので、利用者が対応を決める（保存済みの対応があれば元の区分に戻る）
 */
export function freeeTaxName(code: TaxCategoryCode): string {
  return FREEE_TAX_NAMES.get(code) ?? code;
}

const C = JOURNAL_COLUMNS;

/** freee の仕訳帳の 1 行に置く借方・貸方の明細（どちらか一方だけのこともある） */
type FreeeRow = { debit?: JournalLine | undefined; credit?: JournalLine | undefined };

/**
 * 仕訳の明細を freee の行にする。借方・貸方をそれぞれ行番号の順に並べ、k 番目どうしを 1 行にする。
 * 行数が違えば、多い側の残りは片側だけの行（取込は勘定科目が空の側を読まない）。
 * 取引内容は行に 1 つなので、k 番目どうしの摘要が違えば借方だけの行 → 貸方だけの行に分ける
 * （取込は行ごとに借方 → 貸方の順に読むので、各側の明細の順は保たれる）
 */
function toRows(lines: readonly JournalLine[]): FreeeRow[] {
  const sorted = [...lines].sort((a, b) => a.lineNo - b.lineNo);
  const debits = sorted.filter((l) => l.side === "debit");
  const credits = sorted.filter((l) => l.side === "credit");
  const rows: FreeeRow[] = [];
  for (let k = 0; k < Math.max(debits.length, credits.length); k++) {
    const debit = debits[k];
    const credit = credits[k];
    if (
      debit !== undefined &&
      credit !== undefined &&
      descriptionOf(debit) !== descriptionOf(credit)
    ) {
      rows.push({ debit }, { credit });
    } else {
      rows.push({ debit, credit });
    }
  }
  return rows;
}

const descriptionOf = (line: JournalLine | undefined) => line?.description ?? "";

function sideCells(
  side: Side,
  line: JournalLine | undefined,
  names: FreeeNames,
): Record<string, CsvValue> {
  const cols = C[side];
  if (line === undefined) return {};
  return {
    [cols.account]: names.account(line.accountId),
    [cols.subAccount]: line.subAccountId === null ? "" : names.subAccount(line.subAccountId),
    [cols.amount]: line.amount,
    [cols.taxCategory]: freeeTaxName(line.taxCategory),
    [cols.taxAmount]: line.taxAmount,
    [cols.partner]: line.partnerId === null ? "" : names.partner(line.partnerId),
  };
}

/**
 * 有効な仕訳を freee の仕訳帳の CSV にする（016）。列は取込の列（columns.ts）で、このアプリの freee 取込で読み戻せる。
 * 1 仕訳 = freee の 1 仕訳ID（仕訳の ID）。仕訳は日付・仕訳番号の順。取引日は YYYY/MM/DD。
 * 仕訳のメモは 1 行目の借方の備考に置く（取込は備考を仕訳のメモにする）。タグ・決算整理・登録した方法は空。
 * 税区分は FREEE_TAX_PROPOSALS の逆引きで、逆引きがない区分は区分の表示名（freeeTaxName）。
 * 符号化は encodeCsv（BOM・CRLF・数式注入の対策。`-` などで始まる文字列には ' が付き、取込でも ' は残る）
 */
export function toFreeeJournalCsv(journals: readonly Journal[], names: FreeeNames): string {
  const active = journals
    .filter((j) => j.status === "active")
    .sort((a, b) => (a.date === b.date ? a.journalNo - b.journalNo : a.date < b.date ? -1 : 1));
  const records: CsvValue[][] = [[...JOURNAL_COLUMN_NAMES]];
  for (const journal of active) {
    const rows = toRows(journal.lines);
    rows.forEach((row, i) => {
      const cells: Record<string, CsvValue> = {
        [C.date]: journal.date.replaceAll("-", "/"),
        [C.journalId]: journal.id,
        [C.journalNo]: journal.journalNo,
        [C.lineNo]: i + 1,
        [C.lineCount]: rows.length,
        [C.description]: descriptionOf(row.debit ?? row.credit),
        ...sideCells("debit", row.debit, names),
        ...sideCells("credit", row.credit, names),
      };
      if (i === 0 && journal.memo !== null) cells[C.debit.remarks] = journal.memo;
      records.push(JOURNAL_COLUMN_NAMES.map((name) => cells[name]));
    });
  }
  return encodeCsv(records);
}
