import { useQuery } from "@tanstack/react-query";
import { Loading } from "@/components/loading";
import { ApiErrorMessage } from "@/components/ui/form-error";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { taxParametersQuery } from "./api";
import { formatParameterValue, parameterLabel, sourceHost } from "./labels";

/** 税制の値の対応状況（015）。収録した値と、年分ごとに確かめた記録を表示するだけ */
export function TaxParametersPage() {
  const { data, isPending, error } = useQuery(taxParametersQuery());
  return (
    <main className="grid gap-6 px-4 py-6">
      <h1 className="text-xl font-semibold">税制の値</h1>
      <p className="text-sm text-muted-foreground">
        このアプリが計算に使う税制の値と、年分ごとに確かめた記録です。税務の助言ではないので、申告の前に出典で確かめてください。
      </p>
      <ApiErrorMessage error={error} />
      {isPending && <Loading />}
      {data && (
        <>
          <section className="grid gap-2">
            <h2 className="text-base font-semibold">年分ごとの確認</h2>
            <Table aria-label="年分ごとの確認">
              <TableHeader>
                <TableRow>
                  <TableHead>年分</TableHead>
                  <TableHead>状況</TableHead>
                  <TableHead>確認日</TableHead>
                  <TableHead>内容</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.years.map((y) => (
                  <TableRow key={y.fiscalYear}>
                    <TableCell>{y.fiscalYear}年分</TableCell>
                    <TableCell>{y.status === "reviewed" ? "確認済み" : "未確認"}</TableCell>
                    <TableCell>{y.reviewedOn ?? "—"}</TableCell>
                    <TableCell>{y.note ?? "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </section>
          <section className="grid gap-2">
            <h2 className="text-base font-semibold">収録している値</h2>
            <Table aria-label="収録している値">
              <TableHeader>
                <TableRow>
                  <TableHead>項目</TableHead>
                  <TableHead>適用の期間</TableHead>
                  <TableHead>値</TableHead>
                  <TableHead>出典</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.parameters.map((p) => {
                  const { label, unit } = parameterLabel(p.key);
                  return (
                    <TableRow key={`${p.key}-${p.effectiveFrom}`}>
                      <TableCell>{label}</TableCell>
                      <TableCell>
                        {p.effectiveFrom}〜{p.effectiveTo ?? "期限なし"}
                      </TableCell>
                      <TableCell className="tabular-nums">
                        {formatParameterValue(p.value, unit)}
                      </TableCell>
                      <TableCell>
                        <a
                          href={p.sourceUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="underline"
                        >
                          {sourceHost(p.sourceUrl)}
                        </a>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </section>
        </>
      )}
    </main>
  );
}
