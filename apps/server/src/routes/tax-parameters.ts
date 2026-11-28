import { TAX_PARAMETERS } from "@trebuchet/domain";
import { Hono } from "hono";

/**
 * `/api/settings` の下の税制の値の一覧（015）。収録した値（seed）と出典を返す。
 * 事業体の DB は読まない。認証は既定のまま
 */
export function taxParameterRoutes() {
  return new Hono().get("/tax-parameters", (c) => c.json({ parameters: TAX_PARAMETERS }, 200));
}
