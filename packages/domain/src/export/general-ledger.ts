import type { GeneralLedger } from "@trebuchet/schema";
import { type CsvValue, encodeCsv } from "../reports/csv.ts";

const HEADER = ["勘定科目", "日付", "仕訳番号", "相手科目", "摘要", "借方", "貸方", "残高"];

const nonZero = (n: number) => (n === 0 ? "" : n);

/**
 * 科目ごとの総勘定元帳を 1 つの CSV にする（016 の `帳票/総勘定元帳.csv`）。
 * 既存の総勘定元帳の CSV（`toCsv`）は 1 科目だけなので、勘定科目の列を足して科目ごとに
 * 前期繰越・明細・合計の行を並べる。科目の順は渡された順
 */
export function toGeneralLedgerAllCsv(ledgers: readonly GeneralLedger[]): string {
  const records: CsvValue[][] = [HEADER];
  for (const r of ledgers) {
    const name = r.account.name;
    records.push([name, "", "", "前期繰越", "", "", "", r.broughtForward]);
    for (const e of r.entries) {
      records.push([
        name,
        e.date,
        e.journalNo,
        e.counterpart,
        e.description,
        nonZero(e.debit),
        nonZero(e.credit),
        e.balance,
      ]);
    }
    records.push([name, "", "", "合計", "", r.totals.debit, r.totals.credit, r.closing]);
  }
  return encodeCsv(records);
}
