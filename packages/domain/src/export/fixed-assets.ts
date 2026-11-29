import type { DepreciationMethod } from "@trebuchet/schema";
import { yearOfDate } from "../dates.ts";
import { type CsvValue, encodeCsv } from "../reports/csv.ts";
import type { FixedAssetWithDepreciation } from "../usecases/blue-return.ts";

const METHOD_LABELS: Record<DepreciationMethod, string> = {
  small_asset_28_2: "少額の特例",
  straight_line: "定額法",
  lump_sum: "一括償却",
};

const DISPOSAL_LABELS = { scrap: "除却", sale: "売却" } as const;

/** 償却を計算できない理由（depreciationError.code）の表示 */
const ERROR_LABELS: Record<string, string> = {
  USEFUL_LIFE_UNSUPPORTED: "耐用年数が償却率の表にありません",
  TAX_PARAMETER_MISSING: "該当する税制の値がありません",
  PRIOR_ACCUMULATED_INVALID: "前年までの償却累計額が正しくありません",
};

const HEADER = [
  "名称",
  "数量",
  "取得日",
  "事業供用日",
  "取得価額",
  "償却方法",
  "耐用年数",
  "事業専用割合（%）",
  "資産の科目",
  "前年末までの償却累計額",
  "除却日",
  "除却の種類",
  "備考",
  "償却率（千分率）",
  "償却月数",
  "期首の未償却残高",
  "本年分の普通償却費",
  "本年分の償却費合計",
  "必要経費算入額",
  "期末の未償却残高",
  "除却額",
  "除却の必要経費算入額",
  "計算できない理由",
  "登録した償却累計額",
  "登録した累計の年分",
];

/**
 * 書き出す年度の前年末までの償却累計額。登録値（`priorAccumulated`）は `priorThroughYear` 年分までの値で、
 * 年度の前年末とは限らないので、年度の償却の計算の期首の未償却残高から出す（取得価額 − 期首の残高）。
 * 定額法・一括償却は期首の残高が（登録した累計から積み上げた）前年末の残高。少額の特例は取得した年に全額を
 * 償却するので、取得の年より後の年度なら取得価額、それ以前なら 0。計算できない資産は空
 */
function accumulatedBefore(asset: FixedAssetWithDepreciation, fiscalYear: number): CsvValue {
  const d = asset.depreciation;
  if (d === null) return "";
  if (asset.method === "small_asset_28_2") {
    return yearOfDate(asset.acquiredOn) < fiscalYear ? asset.acquisitionCost : 0;
  }
  return asset.acquisitionCost - d.openingBookValue;
}

/** 年度の償却額の 9 列（計算できなければ空） */
function depreciationCells(asset: FixedAssetWithDepreciation): CsvValue[] {
  const d = asset.depreciation;
  if (d === null) {
    const error = asset.depreciationError;
    return [
      ...Array<CsvValue>(9).fill(""),
      error === null ? "" : (ERROR_LABELS[error.code] ?? error.code),
    ];
  }
  return [
    d.ratePermille,
    d.months,
    d.openingBookValue,
    d.ordinary,
    d.total,
    d.deductible,
    d.closingBookValue,
    d.disposalAmount,
    d.disposalDeductible,
    "",
  ];
}

/**
 * 固定資産台帳を 1 資産 1 行の CSV にする（016 の `固定資産台帳.csv`。009）。
 * 資産の項目と、`listFixedAssets` が付けた年度の償却額。事業専用割合は万分率を % にして出す。
 * `fiscalYear` は償却額を計算した年度（前年末までの償却累計額に使う）
 */
export function toFixedAssetsCsv(
  assets: readonly FixedAssetWithDepreciation[],
  accountName: (accountId: string) => string,
  fiscalYear: number,
): string {
  const records: CsvValue[][] = [HEADER];
  for (const a of assets) {
    records.push([
      a.name,
      a.quantity,
      a.acquiredOn,
      a.inServiceOn,
      a.acquisitionCost,
      METHOD_LABELS[a.method],
      a.usefulLifeYears,
      a.businessRatio / 100,
      accountName(a.assetAccountId),
      accumulatedBefore(a, fiscalYear),
      a.disposedOn,
      a.disposalKind === null ? "" : DISPOSAL_LABELS[a.disposalKind],
      a.note,
      ...depreciationCells(a),
      a.priorAccumulated,
      a.priorThroughYear,
    ]);
  }
  return encodeCsv(records);
}
