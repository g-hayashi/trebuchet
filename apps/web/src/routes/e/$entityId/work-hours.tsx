import { createFileRoute, redirect } from "@tanstack/react-router";
import { WorkHoursQuery } from "@trebuchet/schema";

/**
 * 工数の入力は「請求書を作る」の画面に統合した（工数がない取引先の下で時間を入れる）。
 * 古いブックマーク用に、対象月を引き継いで移る
 */
export const Route = createFileRoute("/e/$entityId/work-hours")({
  validateSearch: WorkHoursQuery.partial(),
  beforeLoad: ({ params, search }) => {
    throw redirect({
      to: "/e/$entityId/invoices/new",
      params,
      search: search.month === undefined ? {} : { month: search.month },
      replace: true,
    });
  },
});
