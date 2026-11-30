import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReceiptDetail } from "@trebuchet/schema";
import { type FormEvent, useMemo, useState } from "react";
import { Loading } from "@/components/loading";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ApiErrorMessage, FieldError } from "@/components/ui/form-error";
import { Input } from "@/components/ui/input";
import { accountsQuery } from "@/features/accounts/api";
import { journalSearchQuery, journalWindowQuery } from "@/features/journals/api";
import { partnersQuery } from "@/features/masters/api";
import { isApiError } from "@/lib/api";
import { addDays } from "@/lib/dates";
import { invalidateLedger } from "@/lib/queries";
import { journalCandidatesQuery, postReceiptLink } from "./api";
import { LinkJournalRow } from "./LinkJournalRow";
import {
  buildJournalCandidates,
  CANDIDATE_VISIBLE_COUNT,
  CANDIDATE_WINDOW_DAYS,
  describeJournal,
  type JournalCandidate,
  type ReceiptValues,
  rankCandidates,
  resolveLinkTarget,
} from "./link-suggestion";
import { useReceiptReading } from "./reading";

type Pick = { journalId: string; reason?: string };

const debitTotal = (journal: { lines: readonly { side: string; amount: number }[] }) =>
  journal.lines.filter((l) => l.side === "debit").reduce((sum, l) => sum + l.amount, 0);

/**
 * 証憑を仕訳に結びつけるダイアログ（010/FR-011・013）。取引年月日の前後の候補（010/R6）と、
 * キーワードで探した仕訳を示し、選ぶと link を送る。
 * 結びついた仕訳がある証憑は付け替えなので `replace: true` で送る。理由の要否は web で判断せず、
 * server が 422 `REASON_REQUIRED` を返したら理由の入力を求めて送り直す。
 * 成功したら仕訳・帳票・証憑のクエリを読み直す（`invalidateLedger`）
 */
export function LinkJournalDialog({
  entityId,
  receipt,
  target,
  open,
  onClose,
}: {
  entityId: string;
  receipt: ReceiptDetail;
  /** 値の入力欄にいま入っている値（未保存を含む）。なければ保存済みの値で探す */
  target?: ReceiptValues | undefined;
  open: boolean;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const replacing = receipt.linkState === "linked";
  const [keyword, setKeyword] = useState("");
  const [searched, setSearched] = useState<string>();
  const [visibleCount, setVisibleCount] = useState(CANDIDATE_VISIBLE_COUNT);
  const found = useInfiniteQuery({
    ...journalSearchQuery(entityId, { includeVoided: false, q: searched }),
    enabled: open && searched !== undefined,
  });
  const [chosen, setChosen] = useState<string>();
  const [reason, setReason] = useState("");

  const link = useMutation({
    mutationFn: (pick: Pick) =>
      postReceiptLink(entityId, receipt.id, {
        journalId: pick.journalId,
        ...(replacing && { replace: true }),
        ...(pick.reason !== undefined && { reason: pick.reason }),
      }),
    onSuccess: async () => {
      await invalidateLedger(queryClient, entityId);
      close();
    },
  });

  const close = () => {
    setChosen(undefined);
    setReason("");
    setKeyword("");
    setSearched(undefined);
    setVisibleCount(CANDIDATE_VISIBLE_COUNT);
    link.reset();
    onClose();
  };

  const needReason = isApiError(link.error, "REASON_REQUIRED");
  const choose = (journalId: string) => {
    setChosen(journalId);
    setReason("");
    link.mutate({ journalId });
  };
  const confirmReason = (e: FormEvent) => {
    e.preventDefault();
    if (chosen === undefined || reason.trim() === "") return;
    link.mutate({ journalId: chosen, reason });
  };
  const search = (e: FormEvent) => {
    e.preventDefault();
    const q = keyword.trim();
    setSearched(q === "" ? undefined : q);
  };

  const backToCandidates = () => {
    setKeyword("");
    setSearched(undefined);
  };

  // 候補の基準は、入力欄にいま入っている値（`target`。保存前を含む）、なければ保存済みの値。日付が空なら受領日。
  // 候補の API は保存済みの値だけで探すので、前後の仕訳（摘要・取引先・科目にも使う）から web で作る。
  // 前後の仕訳が取れないときだけ、候補の API の結果を使う
  const { usable } = useReceiptReading(receipt);
  const linkTarget = resolveLinkTarget(receipt, target);
  const nearby = useQuery({
    ...journalWindowQuery(
      entityId,
      addDays(linkTarget.date, -CANDIDATE_WINDOW_DAYS),
      addDays(linkTarget.date, CANDIDATE_WINDOW_DAYS),
    ),
    enabled: open,
  });
  const candidates = useQuery({
    ...journalCandidatesQuery(entityId, receipt.id),
    enabled: open && nearby.isError,
  });
  const accounts = useQuery({ ...accountsQuery(entityId), enabled: open });
  const partners = useQuery({ ...partnersQuery(entityId), enabled: open });
  const accountsById = useMemo(
    () => new Map((accounts.data ?? []).map((a) => [a.id, { code: a.code, name: a.name }])),
    [accounts.data],
  );
  const partnersById = useMemo(
    () => new Map((partners.data ?? []).map((p) => [p.id, p.name])),
    [partners.data],
  );
  const descriptions = useMemo(
    () =>
      new Map(
        (nearby.data ?? []).map((j) => [j.id, describeJournal(j, accountsById, partnersById)]),
      ),
    [nearby.data, accountsById, partnersById],
  );
  const describe = (journalId: string) => descriptions.get(journalId);
  // 証憑がすでに結びついた仕訳は候補に出さない（1 つの仕訳に複数の証憑を結びつけるときは検索で探す）。
  // 仕訳の一覧が取れないときは判定できないので、全部の候補を出す
  const withReceipts = useMemo(
    () => new Set((nearby.data ?? []).filter((j) => j.receiptCount > 0).map((j) => j.id)),
    [nearby.data],
  );
  // 結びつき済みを外してから上限の件数に絞る（結びつき済みが枠を埋めないように）
  const pool: JournalCandidate[] | undefined = nearby.isSuccess
    ? buildJournalCandidates(
        linkTarget,
        nearby.data.filter((j) => !withReceipts.has(j.id)),
      )
    : candidates.data;
  const poolPending = nearby.isPending || (nearby.isError && candidates.isPending);
  const unlinked = (pool ?? []).filter((c) => !withReceipts.has(c.journal.id));
  const ranked = rankCandidates(
    unlinked,
    { partnerName: linkTarget.partnerName, accountCode: usable?.candidates.accountCode ?? null },
    (c) => describe(c.journal.id),
  );
  const shown = ranked.slice(0, visibleCount);
  const hiddenCount = ranked.length - shown.length;

  const items = found.data?.pages.flatMap((p) => p.journals);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !link.isPending) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>仕訳に結びつける</DialogTitle>
          <DialogDescription>
            {replacing
              ? "いま結びついている仕訳から、別の仕訳に付け替えます。"
              : "この証憑の根拠になる仕訳を選びます。"}
          </DialogDescription>
        </DialogHeader>

        {/* biome-ignore lint/a11y/noRedundantRoles: search 要素の暗黙のロールに未対応の支援技術・ブラウザがあるため明示する */}
        <search role="search" aria-label="仕訳を探す">
          <form noValidate onSubmit={search} className="flex flex-wrap items-end gap-2">
            <div className="grid gap-1">
              <label htmlFor="link-journal-q" className="text-sm font-medium">
                キーワード
              </label>
              <Input
                id="link-journal-q"
                autoComplete="off"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
              />
            </div>
            <Button type="submit" variant="outline">
              検索
            </Button>
          </form>
        </search>

        {searched !== undefined ? (
          <section aria-label="検索結果" className="grid gap-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-medium">検索結果</h3>
              <Button variant="ghost" size="sm" onClick={backToCandidates}>
                候補に戻る
              </Button>
            </div>
            <ApiErrorMessage error={found.error} />
            {found.isPending && <Loading />}
            {items?.length === 0 && (
              <p className="text-sm text-muted-foreground">条件に合う仕訳がありません。</p>
            )}
            <ul className="grid gap-2">
              {items?.map((j) => (
                <LinkJournalRow
                  key={j.id}
                  journalNo={j.journalNo}
                  date={j.date}
                  total={debitTotal(j)}
                  description={describeJournal(j, accountsById, partnersById)}
                  hasReceipts={j.receiptCount > 0}
                  disabled={link.isPending}
                  onChoose={() => choose(j.id)}
                />
              ))}
            </ul>
          </section>
        ) : (
          <section aria-label="候補の仕訳" className="grid gap-2">
            <h3 className="text-sm font-medium">候補（取引年月日の前後）</h3>
            {linkTarget.usesReceivedDate && (
              <p className="text-xs text-muted-foreground">
                取引年月日がないため受領日の前後で探しています
              </p>
            )}
            <ApiErrorMessage error={candidates.error} />
            {poolPending && <Loading />}
            {pool !== undefined && unlinked.length === 0 && (
              <p className="text-sm text-muted-foreground">
                {withReceipts.size > 0
                  ? "候補の仕訳がありません。証憑が結びついた仕訳は、キーワードで探せます。"
                  : "候補の仕訳がありません。"}
              </p>
            )}
            <ul className="grid gap-2">
              {shown.map(({ item: c, reasons, recommended }) => (
                <LinkJournalRow
                  key={c.journal.id}
                  journalNo={c.journal.journalNo}
                  date={c.journal.date}
                  total={c.total}
                  description={describe(c.journal.id)}
                  reasons={reasons}
                  recommended={recommended}
                  disabled={link.isPending}
                  onChoose={() => choose(c.journal.id)}
                />
              ))}
            </ul>
            {hiddenCount > 0 && (
              <Button
                variant="outline"
                size="sm"
                className="justify-self-center"
                onClick={() => setVisibleCount((n) => n + CANDIDATE_VISIBLE_COUNT)}
              >
                ほかの候補を表示（{hiddenCount} 件）
              </Button>
            )}
          </section>
        )}

        {needReason ? (
          <form noValidate onSubmit={confirmReason} className="grid gap-2">
            <label htmlFor="link-reason" className="text-sm font-medium">
              理由
            </label>
            <Input
              id="link-reason"
              autoComplete="off"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              aria-describedby="link-reason-error"
            />
            <FieldError id="link-reason-error" message={link.error?.message} />
            <Button type="submit" disabled={reason.trim() === "" || link.isPending}>
              付け替えを確定
            </Button>
          </form>
        ) : (
          <ApiErrorMessage error={link.error} />
        )}

        <DialogFooter>
          <Button variant="outline" disabled={link.isPending} onClick={close}>
            閉じる
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
