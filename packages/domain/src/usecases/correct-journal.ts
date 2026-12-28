import { auditEntry } from "../audit.ts";
import { combineErrors, type JournalContext, validateJournal } from "../journal.ts";
import { type LineLink, RepositoryConflictError } from "../ports.ts";
import {
  err,
  type Journal,
  type JournalDraft,
  type JournalLine,
  ok,
  type Result,
  type ValidLine,
  validation,
} from "../types.ts";
import { checkCorrectsTarget, loadContext } from "./create-journal.ts";
import {
  checkReason,
  type EditOptions,
  type LedgerDeps,
  loadEditableJournal,
  versionConflict,
} from "./journal-edit.ts";

export type JournalCorrectionInput = JournalDraft & { reason: string; version: number };

/** 訂正前の仕訳で使っている科目・補助科目は、使用停止になっていても訂正後に残せる */
function allowUsedAccounts(ctx: JournalContext, journal: Journal): JournalContext {
  const accountIds = new Set(journal.lines.map((l) => l.accountId));
  const subAccountIds = new Set(journal.lines.flatMap((l) => l.subAccountId ?? []));
  return {
    ...ctx,
    accounts: ctx.accounts.map((a) => (accountIds.has(a.id) ? { ...a, isActive: true } : a)),
    subAccounts: ctx.subAccounts.map((s) =>
      subAccountIds.has(s.id) ? { ...s, isActive: true } : s,
    ),
  };
}

type LineMatch = (a: JournalLine, b: ValidLine) => boolean;

const sameSide: LineMatch = (a, b) => a.side === b.side;
const sameAccount: LineMatch = (a, b) =>
  sameSide(a, b) && a.accountId === b.accountId && a.subAccountId === b.subAccountId;
/** 明細の金額・口座に対応する部分。有効な結びつきの行はここを変えられない */
const sameKey: LineMatch = (a, b) => sameAccount(a, b) && a.amount === b.amount;
const sameTags = (a: readonly string[], b: readonly string[]) => {
  const set = new Set(a);
  return set.size === new Set(b).size && b.every((t) => set.has(t));
};
const sameAll: LineMatch = (a, b) =>
  sameKey(a, b) &&
  a.partnerId === b.partnerId &&
  a.description === b.description &&
  a.taxCategory === b.taxCategory &&
  sameTags(a.tagIds, b.tagIds);

/** 有効な結びつきの行の引き継ぎ先（同じ貸借・科目・補助科目・金額だけ。その中で取引先・摘要・税区分・タグも同じ行を優先） */
const ACTIVE_MATCHES: LineMatch[] = [sameAll, sameKey];
/** 失効済みの結びつきの行の引き継ぎ先（近い順。最後はどの行でも） */
const REVOKED_MATCHES: LineMatch[] = [sameAll, sameKey, sameAccount, sameSide, () => true];

const ACTIVE_LINE_CHANGED =
  "明細と結びついた行の貸借・勘定科目・補助科目・金額は訂正で変えられません。結びつきを外すか、仕訳を取り消して明細から登録し直してください";
const LINKED_BALANCE_CHANGED =
  "明細と結びついた口座（勘定科目・補助科目）の合計額は訂正で変えられません。結びつきを外すか、仕訳を取り消して明細から登録し直してください";
const LINKED_LINE_REMOVED =
  "明細と結びついたことのある行（結びつきを外した行を含む）の数より、行を少なくできません。行数を保って直すか、仕訳を取り消して登録し直してください";

type AccountKey = Pick<ValidLine, "side" | "accountId" | "subAccountId" | "amount">;
const accountKeyOf = (l: AccountKey) => `${l.accountId}\u0000${l.subAccountId ?? ""}`;
/** 口座（科目・補助科目）の差引（借方 − 貸方）の合計 */
const balanceOf = (lines: readonly AccountKey[], account: string) =>
  lines
    .filter((l) => accountKeyOf(l) === account)
    .reduce((sum, l) => sum + (l.side === "debit" ? l.amount : -l.amount), 0);

/**
 * 有効な結びつきの行の口座ごとに、差引の合計が訂正の前後で同じか（明細の金額は口座の動きに対応する。
 * 結びついた行を変えなくても、同じ口座のほかの行で合計が変わると明細と食い違う: 006 INV-44）
 */
function keepsLinkedBalances(
  activeLines: readonly JournalLine[],
  beforeLines: readonly JournalLine[],
  afterLines: readonly ValidLine[],
): boolean {
  const accounts = new Set(activeLines.map(accountKeyOf));
  return [...accounts].every((a) => balanceOf(beforeLines, a) === balanceOf(afterLines, a));
}

/** `olds` の ID を、`matches` の順に、まだ ID のない訂正後の行（`ids` の空き）へ割り当てる。`ids` を書き換える */
function assignTo(
  ids: (string | undefined)[],
  olds: readonly JournalLine[],
  afterLines: readonly ValidLine[],
  matches: readonly LineMatch[],
): boolean {
  for (const match of matches) {
    for (const old of olds) {
      if (ids.includes(old.id)) continue;
      const i = afterLines.findIndex((l, j) => ids[j] === undefined && match(old, l));
      if (i >= 0) ids[i] = old.id;
    }
  }
  return olds.every((l) => ids.includes(l.id));
}

/**
 * 訂正後の行に ID を振る。明細の結びつきが参照する行の ID は訂正後の行に引き継ぐ
 * （結びつきは行を参照し、訂正しても明細は registered のまま: 006 INV-44）。ほかの行は新しい ID。
 * 有効な結びつきを全部割り当て、その口座の合計が変わらないことを確かめてから、失効済みを割り当てる。
 * だめなら VALIDATION（関係は同値なので、割り当ては先着でも、引き継げるかどうかは行の数だけで決まる）
 */
function assignLineIds(
  beforeLines: readonly JournalLine[],
  links: readonly LineLink[],
  afterLines: readonly ValidLine[],
  nextId: () => string,
): Result<JournalLine[]> {
  const activeIds = new Set(links.filter((l) => l.active).map((l) => l.lineId));
  const revokedIds = new Set(links.filter((l) => !l.active).map((l) => l.lineId));
  const active = beforeLines.filter((l) => activeIds.has(l.id));
  const revoked = beforeLines.filter((l) => revokedIds.has(l.id) && !activeIds.has(l.id));
  const ids: (string | undefined)[] = afterLines.map(() => undefined);
  if (!assignTo(ids, active, afterLines, ACTIVE_MATCHES)) {
    return validation(ACTIVE_LINE_CHANGED, { field: "lines" });
  }
  if (!keepsLinkedBalances(active, beforeLines, afterLines)) {
    return validation(LINKED_BALANCE_CHANGED, { field: "lines" });
  }
  if (!assignTo(ids, revoked, afterLines, REVOKED_MATCHES)) {
    return validation(LINKED_LINE_REMOVED, { field: "lines" });
  }
  return ok(afterLines.map((l, i) => ({ ...l, id: ids[i] ?? nextId() })));
}

/**
 * 仕訳を訂正する（US3, FR-019, FR-020）。
 * 日付・メモ・行をすべて置き換えて version を +1 し、変更前後の全内容と理由を audit_log に残す。
 * 締め済みの期間の仕訳は PERIOD_CLOSED（訂正仕訳で直す）
 */
export function correctJournal(
  deps: LedgerDeps,
  journalId: string,
  input: JournalCorrectionInput,
  options: EditOptions = {},
): Result<Journal> {
  const { reason: rawReason, version, ...draft } = input;
  const reason = checkReason(rawReason);
  if (!reason.ok) return reason;

  return deps.ledger.transaction((tx) => {
    const ctx = loadContext(deps.masters);
    const loaded = loadEditableJournal(tx, journalId, version, ctx.periods, options);
    if (!loaded.ok) return loaded;
    const before = loaded.value;

    const validated = validateJournal(draft, allowUsedAccounts(ctx, before));
    if (!validated.ok) return err(combineErrors(validated.error));
    const valid = validated.value;
    if (valid.correctsJournalId !== null && valid.correctsJournalId !== before.correctsJournalId) {
      const targetError = checkCorrectsTarget(tx, valid.correctsJournalId, ctx, before.source);
      if (targetError !== undefined) return err(targetError);
    }

    const now = deps.clock.now();
    const lines = assignLineIds(before.lines, tx.lineLinks(journalId), valid.lines, () =>
      deps.ids.next(),
    );
    if (!lines.ok) return lines;
    let after: Journal;
    try {
      after = tx.replaceJournal(journalId, { ...valid, lines: lines.value }, version, now);
    } catch (e) {
      if (e instanceof RepositoryConflictError) return err(versionConflict(before));
      throw e;
    }
    tx.appendAudit(
      auditEntry(deps, {
        targetType: "journal",
        targetId: journalId,
        action: "correct",
        reason: reason.value,
        before,
        after,
        at: now,
      }),
    );
    return ok(after);
  });
}
