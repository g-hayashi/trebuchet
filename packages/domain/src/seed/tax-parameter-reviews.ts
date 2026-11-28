/** 税制の値を年分ごとに確かめた記録（015）。確認済みは、この記録にある年分だけ */
export type TaxParameterReview = { fiscalYear: number; reviewedOn: string; note: string };

/**
 * 対応状況の一覧の最初の年分。青色申告特別控除の最古の `effectiveFrom`（2020-01-01）の年
 * （`seed/tax-parameters.ts`）。これより前の年分は、このアプリの対象外
 */
export const FIRST_FISCAL_YEAR = 2020;

/**
 * 年分ごとの確認の記録（年分の昇順）。税制の値を足す・直すときは、確かめた年分の行も足す・更新する
 * （`docs/features/003-tax-return.md` の「税制の値の足し方」）。確認日は実際に確かめた日
 */
export const TAX_PARAMETER_REVIEWS: readonly TaxParameterReview[] = [
  {
    fiscalYear: 2024,
    reviewedOn: "2026-11-28",
    note: "このアプリで作った決算書で収録した値を確かめた",
  },
  {
    fiscalYear: 2025,
    reviewedOn: "2026-11-28",
    note: "このアプリで作った決算書で収録した値を確かめた",
  },
  { fiscalYear: 2026, reviewedOn: "2026-11-28", note: "現行の値を確かめた" },
  {
    fiscalYear: 2027,
    reviewedOn: "2026-11-28",
    note: "令和8年度税制改正（令和8年法律第12号）の青色申告特別控除を反映した",
  },
];
