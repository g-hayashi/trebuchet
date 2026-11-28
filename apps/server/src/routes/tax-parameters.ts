import { TAX_PARAMETER_REVIEWS, TAX_PARAMETERS, taxParameterCoverage } from "@trebuchet/domain";
import { Hono } from "hono";
import type { RouteOptions } from "../deps.ts";
import { todayOf } from "../lib/today.ts";

/**
 * `/api/settings` の下の税制の値の対応状況（015）。収録した値（seed）と年分ごとの確認の記録を返す。
 * 事業体の DB は読まない。認証は既定のまま
 */
export function taxParameterRoutes({ clock }: RouteOptions) {
  return new Hono().get("/tax-parameters", (c) =>
    c.json(
      {
        years: taxParameterCoverage(TAX_PARAMETER_REVIEWS, todayOf(clock)),
        parameters: TAX_PARAMETERS,
      },
      200,
    ),
  );
}
