import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { CsvExport } from "@/components/ui/csv-export";
import { ApiErrorMessage } from "@/components/ui/form-error";
import { NativeSelect } from "@/components/ui/input";
import { blueReturnCsvUrl, blueReturnQuery } from "@/features/blue-return/api";
import { DeductionAnswersDialog } from "@/features/blue-return/DeductionAnswersDialog";
import { FormPage1 } from "@/features/blue-return/FormPage1";
import { FormPage2 } from "@/features/blue-return/FormPage2";
import { FormPage3 } from "@/features/blue-return/FormPage3";
import { FormPage4 } from "@/features/blue-return/FormPage4";
import { WarningList } from "@/features/blue-return/WarningList";
import { fiscalPeriodsQuery } from "@/features/periods/api";
import { taxParametersQuery } from "@/features/tax-parameters/api";
import { formatSignedYen } from "@/lib/format";

export const Route = createFileRoute("/e/$entityId/blue-return/$year/")({
  component: BlueReturnPage,
});

/** 年度の切り替え（011/FR-043）。会計期間のある年度を新しい順に並べる。開いている年度は必ず含める */
function YearSwitcher({ entityId, year }: { entityId: string; year: string }) {
  const id = useId();
  const navigate = useNavigate();
  const { data: periods } = useQuery(fiscalPeriodsQuery(entityId));
  const years = [...new Set([...(periods ?? []).map((p) => p.fiscalYear), Number(year)])].sort(
    (a, b) => b - a,
  );
  return (
    <div className="no-print flex items-center gap-2">
      <label htmlFor={id} className="text-sm font-medium">
        年度
      </label>
      <NativeSelect
        id={id}
        className="w-32"
        value={year}
        onChange={(e) =>
          navigate({
            to: "/e/$entityId/blue-return/$year",
            params: { entityId, year: e.target.value },
          })
        }
      >
        {years.map((y) => (
          <option key={y} value={String(y)}>
            {y}年分
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}

/** その年分の税制の値が確認済みかの 1 行（015）。読めなかったときは何も出さず、決算書の表示を止めない */
function TaxParametersNote({ year }: { year: number }) {
  const { data } = useQuery(taxParametersQuery());
  if (!data) return null;
  const coverage = data.years.find((y) => y.fiscalYear === year);
  const reviewed = coverage?.status === "reviewed" && coverage.reviewedOn !== null;
  return (
    <p className="no-print text-sm text-muted-foreground">
      {reviewed
        ? `この年分の税制の値は確認済み（${coverage.reviewedOn}）。`
        : "この年分の税制の値は未確認です。"}{" "}
      <Link to="/settings/tax-parameters" className="underline">
        税制の値の一覧
      </Link>
    </p>
  );
}

/** 第一表に転記する値の1項目。回答がなく金額が null のときは「要件の回答が必要」 */
function TransferValue({ label, amount }: { label: string; amount: number | null }) {
  return (
    <div className="grid gap-1">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-2xl font-semibold tabular-nums">
        {amount === null ? (
          <span className="text-base font-medium text-destructive">要件の回答が必要</span>
        ) : (
          formatSignedYen(amount)
        )}
      </dd>
    </div>
  );
}

/** 青色申告決算書（一般用）。1ページ（損益計算書）と、第一表に転記する値（003/FR-001〜004, 003/FR-008） */
function BlueReturnPage() {
  const { entityId, year } = Route.useParams();
  const { data, error } = useQuery(blueReturnQuery(entityId, year));
  // 控除の要件の回答のダイアログ（011/FR-044）
  const [answersOpen, setAnswersOpen] = useState(false);

  return (
    <main className="blue-return-print grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-xl font-semibold">青色申告決算書 {year}年分</h1>
        <YearSwitcher entityId={entityId} year={year} />
      </div>
      <TaxParametersNote year={Number(year)} />
      <div className="flex flex-wrap items-center justify-end gap-4">
        {data && (
          <div className="no-print flex flex-wrap items-center gap-3">
            <Button variant="outline" onClick={() => window.print()}>
              印刷
            </Button>
            <CsvExport href={blueReturnCsvUrl(entityId, year)} />
          </div>
        )}
      </div>
      <ApiErrorMessage error={error} />
      {data && (
        <>
          <p className="flex flex-wrap items-center gap-3 text-sm">
            <span
              className={
                data.status === "open"
                  ? "rounded-md border border-amber-500/60 bg-amber-50 px-2 py-0.5 text-amber-900"
                  : "rounded-md border px-2 py-0.5"
              }
            >
              {data.status === "open" ? "締め前（暫定）" : "締め済み"}
            </span>
            <span className="text-muted-foreground">{data.formYear}年分の様式</span>
          </p>
          <section
            aria-label="第一表に転記する値"
            className="rounded-lg border-2 border-foreground p-4"
          >
            <h2 className="mb-3 text-sm font-semibold">
              確定申告書 第一表（事業所得）に転記する値
            </h2>
            <dl className="grid gap-4 sm:grid-cols-2">
              <TransferValue label="所得金額（欄45）" amount={data.transfer.businessIncome} />
              <TransferValue
                label="青色申告特別控除額（欄44）"
                amount={data.transfer.blueDeduction}
              />
            </dl>
            {(data.transfer.businessIncome === null || data.transfer.blueDeduction === null) && (
              <p className="no-print mt-3 text-sm text-muted-foreground">
                要件に回答すると控除額が出ます
              </p>
            )}
            <Button
              variant="outline"
              className="no-print mt-3"
              onClick={() => setAnswersOpen(true)}
            >
              要件を直す
            </Button>
            <DeductionAnswersDialog
              entityId={entityId}
              year={year}
              open={answersOpen}
              onOpenChange={setAnswersOpen}
            />
          </section>
          <p className="no-print text-sm">
            <Link
              to="/e/$entityId/blue-return/$year/home-use"
              params={{ entityId, year }}
              className="underline"
            >
              家事按分・地代家賃の内訳
            </Link>
            {" ／ "}
            <Link
              to="/e/$entityId/fixed-assets"
              params={{ entityId }}
              search={{ year: Number(year) }}
              className="underline"
            >
              固定資産台帳
            </Link>
          </p>
          <WarningList entityId={entityId} year={year} warnings={data.warnings} />
          <FormPage1 lines={data.page1.lines} />
          <FormPage2 page2={data.page2} />
          <FormPage3 entityId={entityId} year={year} page3={data.page3} />
          <FormPage4 entityId={entityId} year={year} page4={data.page4} warnings={data.warnings} />
        </>
      )}
    </main>
  );
}
