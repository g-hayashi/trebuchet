import { Button } from "@/components/ui/button";
import { formatYen } from "@/lib/format";
import { cn } from "@/lib/utils";
import { type JournalDescription, type LinkReason, REASON_LABEL } from "./link-suggestion";

/**
 * 「仕訳に結びつける」の候補・検索結果の 1 行。2 段まで（1 段目: 日付・仕訳 No.・根拠・借方合計、
 * 2 段目: 摘要・取引先・科目）で、ボタンは行の右端に揃える。`description` が undefined（仕訳の一覧が
 * 読み込み中・取れない）なら 1 段目だけ
 */
export function LinkJournalRow({
  journalNo,
  date,
  total,
  description,
  reasons = [],
  recommended = false,
  hasReceipts = false,
  disabled,
  onChoose,
}: {
  journalNo: number;
  date: string;
  total: number;
  description: JournalDescription | undefined;
  reasons?: LinkReason[];
  recommended?: boolean;
  /** 証憑がすでに結びついた仕訳（検索結果だけに出る。候補からは外す） */
  hasReceipts?: boolean;
  disabled: boolean;
  onChoose: () => void;
}) {
  const detail = description
    ? [description.memo, description.partnerNames.join("・"), description.accountNames.join(" / ")]
        .filter((part): part is string => part !== null && part !== "")
        .join(" ／ ")
    : "";
  return (
    <li
      className={cn(
        "flex items-center gap-3 rounded-md border p-2",
        recommended && "border-primary bg-primary/5",
      )}
    >
      <div className="grid min-w-0 flex-1 gap-0.5 text-sm">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          {recommended && <strong className="font-semibold text-primary">おすすめ</strong>}
          <span className="tabular-nums">{date}</span>
          <span>仕訳 No.{journalNo}</span>
          {reasons.map((reason) => (
            <strong key={reason} className="text-xs font-medium">
              {REASON_LABEL[reason]}
            </strong>
          ))}
          {hasReceipts && <span className="text-xs text-muted-foreground">証憑あり</span>}
          <span className="ml-auto tabular-nums">
            借方合計 <span className="font-medium">{formatYen(total)}</span>
          </span>
        </div>
        {detail !== "" && <p className="truncate text-muted-foreground">{detail}</p>}
      </div>
      <Button
        variant="outline"
        size="sm"
        disabled={disabled}
        aria-label={`仕訳 No.${journalNo} に結びつける`}
        onClick={onChoose}
      >
        結びつける
      </Button>
    </li>
  );
}
