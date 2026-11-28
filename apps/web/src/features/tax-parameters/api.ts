import { queryOptions } from "@tanstack/react-query";
import { api, unwrap } from "@/lib/api";

// 税制の値の対応状況の API（015）。収録した値と、年分ごとの確認の記録を読むだけ

/** クエリのキー */
export const taxParameterKeys = {
  all: ["tax-parameters"] as const,
};

export const taxParametersQuery = () =>
  queryOptions({
    queryKey: taxParameterKeys.all,
    queryFn: async () => unwrap(await api.api.settings["tax-parameters"].$get()),
  });
