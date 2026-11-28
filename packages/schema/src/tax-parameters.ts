import { z } from "zod";
import { DateString } from "./primitives.ts";

/**
 * 税制の値の対応状況（015）。`GET /api/settings/tax-parameters` の応答。
 * `key` は文字列（domain の `TaxParameterKey` に依存しない。表示名は web が持つ）
 */
export const TaxParameterRow = z.object({
  key: z.string().min(1),
  effectiveFrom: DateString,
  effectiveTo: DateString.nullable(),
  value: z.number().int().positive(),
  sourceUrl: z.string().url(),
});
export type TaxParameterRow = z.infer<typeof TaxParameterRow>;

/** 年分ごとの確認の状況。確認済みは明示的な記録だけで決める */
export const TaxYearCoverage = z.object({
  fiscalYear: z.number().int(),
  status: z.enum(["reviewed", "unreviewed"]),
  reviewedOn: DateString.nullable(),
  note: z.string().nullable(),
});
export type TaxYearCoverage = z.infer<typeof TaxYearCoverage>;

export const TaxParametersView = z.object({
  years: z.array(TaxYearCoverage),
  parameters: z.array(TaxParameterRow),
});
export type TaxParametersView = z.infer<typeof TaxParametersView>;
