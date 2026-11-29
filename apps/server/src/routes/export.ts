import { buildExport } from "@trebuchet/domain";
import { FiscalYearParam } from "@trebuchet/schema";
import { Hono } from "hono";
import { exportDeps, type RouteOptions } from "../deps.ts";
import { respond } from "../errors.ts";
import { attachmentDisposition } from "../lib/attachment.ts";
import { createZip } from "../lib/zip.ts";
import type { TenantEnv } from "../tenant.ts";
import { validate } from "../validator.ts";

/**
 * `/api/entities/:entityId` の下の書き出し（016）。年度の CSV を 1 つの ZIP にして返す。
 * 読み出しだけで、ZIP は 1 回の応答でメモリーに作り、ディスクに残さない。平文なので `no-store`。
 * 会計期間がない年度は 400 VALIDATION（`:year` が 4 桁の数字でないときも同じ）
 */
export function exportRoutes({ clock }: RouteOptions) {
  return new Hono<TenantEnv>().get("/export/:year", validate("param", FiscalYearParam), (c) => {
    const { year } = c.req.valid("param");
    const result = buildExport(exportDeps(c.var.db), { year });
    return respond(c, result, ({ files }) => {
      const encoder = new TextEncoder();
      const zip = createZip(
        files.map((f) => ({ path: f.path, data: encoder.encode(f.text) })),
        { modifiedAt: new Date(clock.now()) },
      );
      return c.body(zip, 200, {
        "Content-Type": "application/zip",
        "Content-Disposition": attachmentDisposition(`trebuchet-export-${year}.zip`),
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
    });
  });
}
