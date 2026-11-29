import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ApiErrorMessage } from "@/components/ui/form-error";
import { NativeSelect } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useCurrentPeriod } from "@/features/periods/current";
import { EXPORT_FILES, exportUrl } from "./api";

const DOWNLOAD_LABEL = "ZIP をダウンロード";

/**
 * 書き出し（016）。年度の帳簿を CSV の ZIP にして保存する。
 * 平文で、このアプリへの復元には使えないので、取り違えないよう注意を示す（バックアップの画面へ案内する）
 */
export function ExportPage({ entityId }: { entityId: string }) {
  const id = useId();
  const { periods, period, error } = useCurrentPeriod(entityId);
  const [chosen, setChosen] = useState<number>();
  const year = chosen ?? period?.fiscalYear;
  const empty = periods !== undefined && periods.length === 0;

  return (
    <main className="grid gap-6">
      <h1 className="text-xl font-semibold">Export</h1>
      <ApiErrorMessage error={error} />
      <Card>
        <CardHeader>
          <CardTitle>年度を選んで書き出す</CardTitle>
          <CardDescription>
            年度の帳簿を CSV にして、1 つの ZIP
            で保存します。税理士に渡す、ほかのソフトへ移る、手元に保管するときに使います。
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-year`}>年度</Label>
              <NativeSelect
                id={`${id}-year`}
                className="w-36"
                value={year === undefined ? "" : String(year)}
                disabled={periods === undefined || empty}
                onChange={(e) => setChosen(Number(e.target.value))}
              >
                {periods?.map((p) => (
                  <option key={p.id} value={String(p.fiscalYear)}>
                    {p.fiscalYear}年度
                  </option>
                ))}
              </NativeSelect>
            </div>
            {year === undefined ? (
              <Button disabled>{DOWNLOAD_LABEL}</Button>
            ) : (
              <a href={exportUrl(entityId, year)} download className={buttonVariants()}>
                {DOWNLOAD_LABEL}
              </a>
            )}
          </div>
          {empty && (
            <p className="text-sm text-muted-foreground">
              会計期間がありません。先に{" "}
              <Link to="/e/$entityId/periods" params={{ entityId }} className="underline">
                会計期間と移行
              </Link>{" "}
              で会計期間を作ってください。
            </p>
          )}
        </CardContent>
      </Card>

      <section
        role="note"
        aria-label="Export の注意"
        className="grid max-w-2xl gap-2 rounded-md border bg-muted/30 p-3 text-sm"
      >
        <p>
          書き出したファイルは暗号化されず、平文で保存されます。保管と受け渡しに気をつけてください。
        </p>
        <p>
          このファイルからは復元できません。控えは
          <Link to="/settings/backup" className="underline">
            バックアップ
          </Link>
          で取ってください。
        </p>
        <p>
          証憑の原本は含まれません。原本は
          <Link to="/e/$entityId/receipts" params={{ entityId }} className="underline">
            証憑の画面
          </Link>
          から 1 件ずつ保存できます。
        </p>
      </section>

      <Card>
        <CardHeader>
          <CardTitle>ZIP に入るファイル</CardTitle>
        </CardHeader>
        <CardContent>
          <Table aria-label="ZIP に入るファイル">
            <TableHeader>
              <TableRow>
                <TableHead>ファイル</TableHead>
                <TableHead>中身</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {EXPORT_FILES.map((file) => (
                <TableRow key={file.name}>
                  <TableCell className="font-mono">{file.name}</TableCell>
                  <TableCell>{file.description}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </main>
  );
}
