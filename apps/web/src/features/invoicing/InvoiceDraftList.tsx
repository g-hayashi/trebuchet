import { useMutation } from "@tanstack/react-query";
import { type FormEvent, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { ApiErrorMessage, FieldError } from "@/components/ui/form-error";
import { Input } from "@/components/ui/input";
import { parseHalfStep } from "@/lib/format";
import { type InvoiceDraftResult, putWorkHours } from "./api";
import { InvoiceDraftEditor } from "./InvoiceDraftEditor";

const SKIP_REASONS = {
  NO_HOURS: "工数が未入力のため、案を作りませんでした。",
  ZERO_HOURS: "工数が 0 時間のため、案を作りませんでした。",
} as const;

const HOURS_ERROR = "0.5 時間単位で入力してください";

/**
 * 工数がなくて飛ばした（時間単価型の）取引先に、その月の時間を入れる。
 * 保存はこの取引先だけ（PUT は送った取引先だけを上書きする）。成功したら `onSaved` で案を作り直す
 */
function HoursForm({
  entityId,
  month,
  partnerId,
  partnerName,
  onSaved,
}: {
  entityId: string;
  month: string;
  partnerId: string;
  partnerName: string;
  onSaved: () => void;
}) {
  const errorId = useId();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string>();
  const save = useMutation({
    mutationFn: (hours: number) => putWorkHours(entityId, month, [{ partnerId, hours }]),
    onSuccess: onSaved,
  });
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    save.reset();
    const hours = parseHalfStep(value);
    setError(hours === null ? HOURS_ERROR : undefined);
    if (hours !== null) save.mutate(hours);
  };
  return (
    <form noValidate className="mt-1 grid gap-1" onSubmit={onSubmit}>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="number"
          inputMode="decimal"
          step={0.5}
          min={0}
          className="w-28 text-right tabular-nums"
          aria-label={`${partnerName} の時間`}
          aria-invalid={error ? true : undefined}
          aria-describedby={errorId}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <span>時間</span>
        <Button type="submit" variant="outline" size="sm" disabled={save.isPending}>
          この時間で案を作る
        </Button>
      </div>
      <FieldError id={errorId} message={error} />
      <ApiErrorMessage error={save.error} />
    </form>
  );
}

/** 請求書の案の一覧（取引先ごとに 1 通）と、案を作れなかった取引先 */
export function InvoiceDraftList({
  entityId,
  month,
  result,
  partnerNames,
  inactivePartnerIds,
  issuedInvoices,
  onHoursSaved,
}: {
  entityId: string;
  /** 案の対象月。工数の保存の月 */
  month: string;
  result: InvoiceDraftResult;
  /** 工数を保存したあとに呼ぶ（案の作り直し） */
  onHoursSaved: () => void;
  partnerNames: Map<string, string>;
  /** 使用停止の取引先。案にも「作れなかった」の知らせにも出さない（011 FR-033） */
  inactivePartnerIds?: ReadonlySet<string>;
  /** 発行済み（未取消）の請求書。キーは `${partnerId}-${対象月}` */
  issuedInvoices?: ReadonlyMap<string, { id: string; invoiceNo: string }>;
}) {
  const nameOf = (partnerId: string) => partnerNames.get(partnerId) ?? partnerId;
  const active = (partnerId: string) => !inactivePartnerIds?.has(partnerId);
  const drafts = result.drafts.filter((d) => active(d.partnerId));
  const skipped = result.skipped.filter((s) => active(s.partnerId));
  const keyOf = (d: { partnerId: string; targetMonth: string }) =>
    `${d.partnerId}-${d.targetMonth}`;
  // 主な操作（variant=default）の「発行する」は、先頭の未発行の案だけ。発行すると次の案に移る（011 ui-shell §7）
  const primaryKey = drafts.map(keyOf).find((key) => !issuedInvoices?.has(key));
  return (
    <div className="grid gap-4">
      {drafts.length === 0 && (
        <p className="text-sm text-muted-foreground">この月の請求書の案はありません。</p>
      )}
      {drafts.map((draft) => (
        <InvoiceDraftEditor
          key={keyOf(draft)}
          entityId={entityId}
          draft={draft}
          partnerName={nameOf(draft.partnerId)}
          existing={issuedInvoices?.get(keyOf(draft))}
          primary={keyOf(draft) === primaryKey}
        />
      ))}
      {skipped.length > 0 && (
        <ul className="grid gap-3 text-sm text-muted-foreground">
          {skipped.map((s) => (
            <li key={s.partnerId}>
              <span>
                {nameOf(s.partnerId)}: {SKIP_REASONS[s.reason]}
              </span>
              <HoursForm
                entityId={entityId}
                month={month}
                partnerId={s.partnerId}
                partnerName={nameOf(s.partnerId)}
                onSaved={onHoursSaved}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
