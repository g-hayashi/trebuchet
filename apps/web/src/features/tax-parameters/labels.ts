import { formatYen } from "@/lib/format";

// 税制の値の表示名と単位（015）。API の key は文字列で、表示名は web が持つ

type Unit = "円" | "年" | "か月" | "営業日" | "px" | "万分率" | "";

const PARAMETER_LABELS: Record<string, { label: string; unit: Unit }> = {
  SMALL_ASSET_THRESHOLD: { label: "少額減価償却資産の特例の基準額（1 件あたり）", unit: "円" },
  SMALL_ASSET_ANNUAL_LIMIT: { label: "少額減価償却資産の特例の年間の上限", unit: "円" },
  BLUE_DEDUCTION_MAX: { label: "青色申告特別控除（最大）", unit: "円" },
  BLUE_DEDUCTION_STANDARD: { label: "青色申告特別控除（標準）", unit: "円" },
  BLUE_DEDUCTION_BASIC: { label: "青色申告特別控除（基本）", unit: "円" },
  LUMP_SUM_COST_MIN: { label: "一括償却資産の取得価額の下限", unit: "円" },
  LUMP_SUM_COST_MAX: { label: "一括償却資産の取得価額の上限", unit: "円" },
  LUMP_SUM_YEARS: { label: "一括償却の年数", unit: "年" },
  OPENING_COST_AMORTIZATION_MONTHS: { label: "開業費の償却の月数", unit: "か月" },
  RECEIPT_INPUT_CYCLE_MONTHS: {
    label: "証憑の入力期間（業務の処理に係る通常の期間）",
    unit: "か月",
  },
  RECEIPT_INPUT_GRACE_BUSINESS_DAYS: { label: "証憑の入力の猶予", unit: "営業日" },
  RECEIPT_SCAN_MIN_LONG_PX: { label: "証憑の画像の長辺の目安", unit: "px" },
  RECEIPT_SCAN_MIN_SHORT_PX: { label: "証憑の画像の短辺の目安", unit: "px" },
  WITHHOLDING_THRESHOLD: { label: "源泉徴収の税率が変わる境目", unit: "円" },
  WITHHOLDING_RATE_LOW: { label: "源泉徴収の税率（境目まで）", unit: "万分率" },
  WITHHOLDING_RATE_HIGH: { label: "源泉徴収の税率（境目を超える分）", unit: "万分率" },
};

/** key の表示名と単位。知らない key は key のまま、単位なし */
export function parameterLabel(key: string): { label: string; unit: Unit } {
  return PARAMETER_LABELS[key] ?? { label: key, unit: "" };
}

/** 値を単位つきで表示する。円は 3 桁区切り、万分率は 100 で割って小数 2 桁の % */
export function formatParameterValue(value: number, unit: Unit): string {
  if (unit === "円") return `${formatYen(value)}円`;
  if (unit === "万分率") return `${(value / 100).toFixed(2)}%`;
  if (unit === "") return String(value);
  return `${value}${unit}`;
}

/** 出典の URL のホスト名。URL として読めなければそのまま */
export function sourceHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}
