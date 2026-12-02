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
 * 時間単価型の取引先に、その月の時間を入れる（工数がなくて飛ばした取引先と、保存済みの工数を直す取引先）。
 * 保存はこの取引先だけ（PUT は送った取引先だけを上書きする）。成功したら `onSaved` で案を作り直す
 */
function HoursForm({
  entityId,
  month,
  partnerId,
  partnerName,
  initialHours,
  submitLabel = "この時間で案を作る",
  onSaveStart,
  onSaveFailed,
  onSaved,
  onCancel,
}: {
  entityId: string;
  month: string;
  partnerId: string;
  partnerName: string;
  /** 入力欄の初めの値（保存済みの工数を直すとき） */
  initialHours?: number;
  submitLabel?: string;
  /** 保存を始めたとき。案が古くなる可能性があるので、新しい案ができるまで発行を止める */
  onSaveStart: () => void;
  /** 保存に失敗したとき（工数は変わっていないので、案は古くない） */
  onSaveFailed: () => void;
  onSaved: () => void;
  onCancel?: () => void;
}) {
  const errorId = useId();
  const [value, setValue] = useState(initialHours === undefined ? "" : String(initialHours));
  const [error, setError] = useState<string>();
  const save = useMutation({
    mutationFn: (hours: number) => putWorkHours(entityId, month, [{ partnerId, hours }]),
    onMutate: onSaveStart,
    onError: onSaveFailed,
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
          {submitLabel}
        </Button>
        {onCancel && (
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
            やめる
          </Button>
        )}
      </div>
      <FieldError id={errorId} message={error} />
      <ApiErrorMessage error={save.error} />
    </form>
  );
}

/**
 * 案ができた時間単価型の取引先の、保存済みの工数。直して案を作り直せる。
 * 案の数量の編集（下の案だけを直す。保存しない）とは別で、こちらは工数を保存して案を作り直す
 */
function SavedHours({
  entityId,
  month,
  partnerId,
  partnerName,
  hours,
  onSaveStart,
  onSaveFailed,
  onSaved,
}: {
  entityId: string;
  month: string;
  partnerId: string;
  partnerName: string;
  hours: number;
  onSaveStart: () => void;
  onSaveFailed: () => void;
  onSaved: () => void;
}) {
  const [editing, setEditing] = useState(false);
  return (
    <fieldset aria-label={`${partnerName} の工数`} className="grid min-w-0 gap-1 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="tabular-nums">工数 {hours} 時間</span>
        {!editing && (
          <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>
            工数を直す
          </Button>
        )}
      </div>
      {editing && (
        <>
          <p className="text-muted-foreground">
            保存した工数を直して案を作り直します。案の数量だけを直すときは、下の案の数量を編集してください（保存はされません）
          </p>
          <HoursForm
            entityId={entityId}
            month={month}
            partnerId={partnerId}
            partnerName={partnerName}
            initialHours={hours}
            submitLabel="この時間で案を作り直す"
            onSaveStart={onSaveStart}
            onSaveFailed={onSaveFailed}
            onSaved={onSaved}
            onCancel={() => setEditing(false)}
          />
        </>
      )}
    </fieldset>
  );
}

/** 時間単価型の案（数量と単位「時間」の 1 行）の工数。月額定額型の案は null */
function hoursOfDraft(draft: InvoiceDraftResult["drafts"][number]): number | null {
  const [item] = draft.items;
  return draft.items.length === 1 && item?.unit === "時間" && item.quantity !== undefined
    ? item.quantity
    : null;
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
  rebuildFailed = false,
}: {
  entityId: string;
  /** 案の対象月。工数の保存の月 */
  month: string;
  result: InvoiceDraftResult;
  /** 工数を保存したあとに呼ぶ（案の作り直し） */
  onHoursSaved: () => void;
  /** 工数を保存したあとの案の作り直しが失敗した */
  rebuildFailed?: boolean;
  partnerNames: Map<string, string>;
  /** 使用停止の取引先。案にも「作れなかった」の知らせにも出さない（011 FR-033） */
  inactivePartnerIds?: ReadonlySet<string>;
  /** 発行済み（未取消）の請求書。キーは `${partnerId}-${対象月}` */
  issuedInvoices?: ReadonlyMap<string, { id: string; invoiceNo: string }>;
}) {
  // 工数の保存を始めてから新しい案に置き換わるまで、今の案は古いかもしれない（どの案の数量が変わるかは
  // 作り直すまで分からない）ので、全部の案の発行を止める。新しい案ができると key が変わり、この状態ごと作り直される
  const [phase, setPhase] = useState<"idle" | "saving" | "rebuilding">("idle");
  const stale = phase !== "idle";
  const hoursHandlers = {
    onSaveStart: () => setPhase("saving"),
    onSaveFailed: () => setPhase("idle"),
    onSaved: () => {
      setPhase("rebuilding");
      onHoursSaved();
    },
  };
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
      {stale && (
        <p role="status" className="text-sm text-muted-foreground">
          {phase === "rebuilding" && rebuildFailed
            ? "案を作り直せませんでした。「内容を確認する」で作り直してください（作り直すまで、今の案は発行できません）"
            : "案を作り直しています。作り直すまで、今の案は発行できません"}
        </p>
      )}
      {drafts.length === 0 && (
        <p className="text-sm text-muted-foreground">この月の請求書の案はありません。</p>
      )}
      {drafts.map((draft) => {
        const hours = hoursOfDraft(draft);
        return (
          <div key={keyOf(draft)} className="grid gap-2">
            {hours !== null && (
              <SavedHours
                entityId={entityId}
                month={month}
                partnerId={draft.partnerId}
                partnerName={nameOf(draft.partnerId)}
                hours={hours}
                {...hoursHandlers}
              />
            )}
            <InvoiceDraftEditor
              entityId={entityId}
              draft={draft}
              partnerName={nameOf(draft.partnerId)}
              existing={issuedInvoices?.get(keyOf(draft))}
              primary={keyOf(draft) === primaryKey}
              locked={stale}
            />
          </div>
        );
      })}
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
                {...hoursHandlers}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
