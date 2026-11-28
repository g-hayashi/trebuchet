import { queryOptions } from "@tanstack/react-query";
import { api, unwrap } from "@/lib/api";

// 税制の値の一覧の API（015）。収録した値と出典を読むだけ

/** クエリのキー */
export const taxParameterKeys = {
  all: ["tax-parameters"] as const,
};

export const taxParametersQuery = () =>
  queryOptions({
    queryKey: taxParameterKeys.all,
    queryFn: async () => unwrap(await api.api.settings["tax-parameters"].$get()),
  });
