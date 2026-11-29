import type { GeneralLedger, GeneralLedgerEntry } from "@trebuchet/schema";
import type { Account, PostedLine } from "../types.ts";
import {
  compareLines,
  debitNet,
  isActive,
  type OpeningInput,
  reportAccount,
  toSide,
} from "./common.ts";

export type GeneralLedgerInput = {
  accounts: readonly Account[];
  opening: readonly OpeningInput[];
  lines: readonly PostedLine[];
  periodStart: string;
  from: string;
  to: string;
  accountId: string;
  /** 指定すると、その補助科目の期首残高と行だけで計算する */
  subAccount: { id: string; name: string } | null;
};

/** 相手科目の名前。相手側の科目が 1 つならその科目、複数なら「諸口」 */
export const MIXED_COUNTERPART = "諸口";

/** 有効な行を仕訳ごとにまとめる（相手科目の判定用） */
function groupActiveByJournal(lines: readonly PostedLine[]): Map<string, PostedLine[]> {
  const byJournal = new Map<string, PostedLine[]>();
  for (const l of lines) {
    if (!isActive(l)) continue;
    const list = byJournal.get(l.journalId);
    if (list === undefined) byJournal.set(l.journalId, [l]);
    else list.push(l);
  }
  return byJournal;
}

/**
 * 1 科目（または補助科目）の元帳の組み立て。`opening` はその科目の期首残高、`own` はその科目の有効な行で
 * 会計期間の開始日から `to` までのもの。`journalLines` は仕訳ごとの有効な行（相手科目の判定）
 */
function composeLedger(
  account: Account,
  subAccount: { id: string; name: string } | null,
  range: { from: string; to: string },
  opening: readonly OpeningInput[],
  own: readonly PostedLine[],
  journalLines: ReadonlyMap<string, readonly PostedLine[]>,
): GeneralLedger {
  const side = account.normalSide;

  let broughtForward = 0;
  for (const o of opening) broughtForward += toSide(debitNet(o), side);

  const inRange: PostedLine[] = [];
  for (const l of own) {
    if (l.date < range.from) broughtForward += toSide(debitNet(l), side);
    else inRange.push(l);
  }
  inRange.sort(compareLines);

  const counterpart = (l: PostedLine) => {
    const names = new Set(
      (journalLines.get(l.journalId) ?? [])
        .filter((x) => x.side !== l.side)
        .map((x) => x.accountName),
    );
    return names.size === 1 ? ([...names][0] ?? MIXED_COUNTERPART) : MIXED_COUNTERPART;
  };

  let balance = broughtForward;
  const totals = { debit: 0, credit: 0 };
  const entries = inRange.map((l): GeneralLedgerEntry => {
    balance += toSide(debitNet(l), side);
    totals[l.side] += l.amount;
    return {
      journalId: l.journalId,
      journalNo: l.journalNo,
      date: l.date,
      lineNo: l.lineNo,
      counterpart: counterpart(l),
      description: l.description ?? l.memo,
      debit: l.side === "debit" ? l.amount : 0,
      credit: l.side === "credit" ? l.amount : 0,
      balance,
    };
  });

  return {
    kind: "general-ledger",
    from: range.from,
    to: range.to,
    account: reportAccount(account),
    subAccount,
    broughtForward,
    entries,
    totals,
    closing: balance,
  };
}

/** 会計期間の開始日から `to` までの有効な行か */
const inPeriod = (l: PostedLine, periodStart: string, to: string) =>
  isActive(l) && l.date >= periodStart && l.date <= to;

/**
 * 総勘定元帳（FR-027）: 前期繰越から、日付 → 仕訳番号の順に取引と残高（科目の通常の側を正）の推移を出す
 */
export function buildGeneralLedger(input: GeneralLedgerInput): GeneralLedger {
  const account = input.accounts.find((a) => a.id === input.accountId);
  if (account === undefined) throw new Error(`科目がありません: ${input.accountId}`);
  const subId = input.subAccount?.id;
  const matches = (l: { accountId: string; subAccountId?: string | null | undefined }) =>
    l.accountId === account.id && (subId === undefined || l.subAccountId === subId);

  return composeLedger(
    account,
    input.subAccount,
    input,
    input.opening.filter(matches),
    input.lines.filter((l) => matches(l) && inPeriod(l, input.periodStart, input.to)),
    groupActiveByJournal(input.lines),
  );
}

export type GeneralLedgersInput = Omit<GeneralLedgerInput, "accountId" | "subAccount"> & {
  accountIds: readonly string[];
};

/**
 * 複数の科目の総勘定元帳を、行と期首残高を 1 回だけ走査して組み立てる（016 の書き出し）。
 * `accountIds` の順に、`buildGeneralLedger`（補助科目なし）と同じ結果を返す。
 * 科目がなければ `buildGeneralLedger` と同じく例外
 */
export function buildGeneralLedgers(input: GeneralLedgersInput): GeneralLedger[] {
  const openingByAccount = new Map<string, OpeningInput[]>();
  for (const o of input.opening) {
    const list = openingByAccount.get(o.accountId);
    if (list === undefined) openingByAccount.set(o.accountId, [o]);
    else list.push(o);
  }
  const linesByAccount = new Map<string, PostedLine[]>();
  for (const l of input.lines) {
    if (!inPeriod(l, input.periodStart, input.to)) continue;
    const list = linesByAccount.get(l.accountId);
    if (list === undefined) linesByAccount.set(l.accountId, [l]);
    else list.push(l);
  }
  const journalLines = groupActiveByJournal(input.lines);
  return input.accountIds.map((accountId) => {
    const account = input.accounts.find((a) => a.id === accountId);
    if (account === undefined) throw new Error(`科目がありません: ${accountId}`);
    return composeLedger(
      account,
      null,
      input,
      openingByAccount.get(accountId) ?? [],
      linesByAccount.get(accountId) ?? [],
      journalLines,
    );
  });
}
