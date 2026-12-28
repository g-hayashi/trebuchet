import { auditEntry } from "../audit.ts";
import { combineErrors, type JournalContext, validateJournal } from "../journal.ts";
import { RepositoryConflictError } from "../ports.ts";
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

/** 訂正前の行に近い順（同じ貸借・科目・補助科目・金額 → 金額だけ違う → 貸借だけ同じ → どれでも） */
const LINE_MATCHES: ((a: JournalLine, b: ValidLine) => boolean)[] = [
  (a, b) =>
    a.side === b.side &&
    a.accountId === b.accountId &&
    a.subAccountId === b.subAccountId &&
    a.amount === b.amount,
  (a, b) => a.side === b.side && a.accountId === b.accountId && a.subAccountId === b.subAccountId,
  (a, b) => a.side === b.side,
  () => true,
];

/**
 * 訂正後の行に ID を振る。明細の結びつきが指す行（`linkedIds`）の ID は、訂正後のいちばん近い行に引き継ぐ
 * （結びつきは行を参照し、訂正しても明細は registered のまま: 006 INV-44）。ほかの行は新しい ID。
 * 引き継ぐ先の行が足りなければ undefined
 */
function assignLineIds(
  beforeLines: readonly JournalLine[],
  linkedIds: readonly string[],
  afterLines: readonly ValidLine[],
  nextId: () => string,
): JournalLine[] | undefined {
  const ids: (string | undefined)[] = afterLines.map(() => undefined);
  const linked = beforeLines.filter((l) => linkedIds.includes(l.id));
  for (const matches of LINE_MATCHES) {
    for (const old of linked) {
      if (ids.includes(old.id)) continue;
      const i = afterLines.findIndex((l, j) => ids[j] === undefined && matches(old, l));
      if (i >= 0) ids[i] = old.id;
    }
  }
  if (linked.some((l) => !ids.includes(l.id))) return undefined;
  return afterLines.map((l, i) => ({ ...l, id: ids[i] ?? nextId() }));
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
    const lines = assignLineIds(before.lines, tx.linkedLineIds(journalId), valid.lines, () =>
      deps.ids.next(),
    );
    if (lines === undefined) {
      return validation("明細と結びついた行は削除できません", { field: "lines" });
    }
    let after: Journal;
    try {
      after = tx.replaceJournal(journalId, { ...valid, lines }, version, now);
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
