import { z } from "zod";
import { DateString } from "./primitives.ts";

/**
 * 収録している税制の値と出典の一覧（015）。`GET /api/settings/tax-parameters` の応答。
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

export const TaxParametersView = z.object({
  parameters: z.array(TaxParameterRow),
});
export type TaxParametersView = z.infer<typeof TaxParametersView>;
