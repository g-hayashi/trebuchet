import type { WithholdingSummary } from "@trebuchet/schema";
import { type CsvValue, encodeCsv } from "../reports/csv.ts";

const HEADER = ["取引先", "請求書番号", "入金日", "消し込みの額", "源泉徴収税額"];

/**
 * 年間の源泉徴収の一覧を 1 行 1 入金の CSV にする（016 の `源泉徴収.csv`。013）。
 * 並びは集計のまま（取引先名の順、入金日の順）。最後に年間の合計の行を付ける
 */
export function toWithholdingCsv(summary: WithholdingSummary): string {
  const records: CsvValue[][] = [HEADER];
  for (const partner of summary.partners) {
    for (const p of partner.payments) {
      records.push([
        partner.partnerName,
        p.invoiceNo,
        p.receivedOn,
        p.applied,
        p.withholdingAmount,
      ]);
    }
  }
  records.push(["合計", "", "", summary.appliedTotal, summary.withholdingTotal]);
  return encodeCsv(records);
}
