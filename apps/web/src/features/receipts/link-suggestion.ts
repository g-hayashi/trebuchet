import { normalizeForSearch } from "@/lib/format";

// 証憑の結びつけ先の提案（G4）。server が返した候補に根拠の点を付けて並べ直すだけ。自動で結びつけない

/**
 * 候補を探す前後の日数。server の domain の `RECEIPT_CANDIDATE_WINDOW_DAYS` と同じ値
 * （web は domain に依存しないので値を写す。候補 API の範囲と合わせるための値）
 */
export const CANDIDATE_WINDOW_DAYS = 14;

/** 候補の行に出す一覧の件数。残りは「ほかの候補を表示」で開く */
export const CANDIDATE_VISIBLE_COUNT = 5;

/** 受領日（ISO 8601 の UTC）の日本時間（Asia/Tokyo）の日付。server の基準日と同じ */
function tokyoDate(iso: string): string {
  return new Date(Date.parse(iso) + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * 候補に出す上限。server の domain の `RECEIPT_CANDIDATE_LIMIT`
 * （packages/domain/src/receipts/candidates.ts）と同じ値を写す
 */
export const CANDIDATE_LIMIT = 20;

/** 証憑の値の入力欄にいま入っている値（保存前を含む。空欄・数値にできない金額は null） */
export type ReceiptValues = {
  transactionDate: string | null;
  amount: number | null;
  partnerName: string | null;
};

/**
 * 候補を探す基準。`values`（入力欄の値）、なければ保存済みの値。日付が空なら受領日で、
 * そのとき `usesReceivedDate` が true
 */
export type LinkTarget = {
  date: string;
  amount: number | null;
  partnerName: string | null;
  usesReceivedDate: boolean;
};

/** 4 桁の年の、実在する日の YYYY-MM-DD か（type=date は 5 桁以上の年も入る） */
function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value;
}

export function resolveLinkTarget(
  receipt: ReceiptValues & { receivedAt: string },
  values?: ReceiptValues | undefined,
): LinkTarget {
  const { transactionDate, amount, partnerName } = values ?? receipt;
  // 入力中の値が日付として正しくなければ受領日を使う（日付の計算で落ちないように）
  const date = transactionDate !== null && isIsoDate(transactionDate) ? transactionDate : null;
  return {
    date: date ?? tokyoDate(receipt.receivedAt),
    amount,
    partnerName,
    usesReceivedDate: date === null,
  };
}

/** 仕訳の借方合計 */
export const debitTotal = (journal: { lines: readonly { side: string; amount: number }[] }) =>
  journal.lines.reduce((sum, l) => (l.side === "debit" ? sum + l.amount : sum), 0);

/** 候補（server の `JournalCandidate` と同じ形） */
export type JournalCandidate = {
  journal: { id: string; journalNo: number; date: string; status: "active" | "voided" };
  /** 借方合計 */
  total: number;
  /** 基準日との日数の差（絶対値） */
  daysDiff: number;
  /** 借方合計 = 金額（金額が未入力なら false） */
  amountMatches: boolean;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

/**
 * 前後の仕訳から候補を作る。server の `rankJournalCandidates`（packages/domain/src/receipts/candidates.ts）と
 * 同じ規則: 基準日 ± `CANDIDATE_WINDOW_DAYS` 日の取消でない仕訳を、
 * ①借方合計 = 金額 ②日付の差 ③金額の差 ④仕訳番号 の順に並べる。
 * 件数は切り詰めない: 同額の仕訳が上限より多いとき、取引先・科目が一致する仕訳が落ちないように、
 * 呼び出し側が `rankCandidates` で根拠を評価したあとに `CANDIDATE_LIMIT` 件に絞る
 */
export function buildJournalCandidates(
  target: Pick<LinkTarget, "date" | "amount">,
  journals: readonly {
    id: string;
    journalNo: number;
    date: string;
    status: "active" | "voided";
    lines: readonly { side: string; amount: number }[];
  }[],
): JournalCandidate[] {
  const { amount } = target;
  const candidates: JournalCandidate[] = [];
  for (const j of journals) {
    if (j.status !== "active") continue;
    const daysDiff = Math.abs(daysBetween(target.date, j.date));
    if (daysDiff > CANDIDATE_WINDOW_DAYS) continue;
    const total = debitTotal(j);
    candidates.push({
      journal: { id: j.id, journalNo: j.journalNo, date: j.date, status: j.status },
      total,
      daysDiff,
      amountMatches: amount !== null && total === amount,
    });
  }
  const amountGap = (c: JournalCandidate) => (amount === null ? 0 : Math.abs(c.total - amount));
  candidates.sort(
    (a, b) =>
      Number(b.amountMatches) - Number(a.amountMatches) ||
      a.daysDiff - b.daysDiff ||
      amountGap(a) - amountGap(b) ||
      a.journal.journalNo - b.journal.journalNo,
  );
  return candidates;
}

export type LinkReason = "amount" | "partner" | "account";

export const REASON_LABEL: Record<LinkReason, string> = {
  amount: "金額が一致",
  partner: "取引先が一致",
  account: "科目が一致",
};

/** 候補の行に出す、仕訳の摘要・取引先名・科目名と、科目の突き合わせに使う科目コード */
export type JournalDescription = {
  memo: string | null;
  partnerNames: string[];
  accountNames: string[];
  accountCodes: string[];
};

type DescribedJournal = {
  memo: string | null;
  lines: readonly {
    side: "debit" | "credit";
    accountId: string;
    partnerId: string | null;
    description: string | null;
  }[];
};

const distinct = (values: string[]) => [...new Set(values)];

/**
 * 仕訳の摘要（memo、なければ最初に説明のある行）と、取引先・科目の名前（重複なし。借方の科目が先）。
 * 引けない取引先・科目は飛ばす
 */
export function describeJournal(
  journal: DescribedJournal,
  accounts: ReadonlyMap<string, { code: string; name: string }>,
  partners: ReadonlyMap<string, string>,
): JournalDescription {
  const memo = journal.memo?.trim() ? journal.memo : undefined;
  const lineDescription = journal.lines.find((l) => l.description?.trim())?.description;
  const lines = [
    ...journal.lines.filter((l) => l.side === "debit"),
    ...journal.lines.filter((l) => l.side === "credit"),
  ];
  const linked = lines.flatMap((l) => {
    const account = accounts.get(l.accountId);
    return account ? [account] : [];
  });
  return {
    memo: memo ?? lineDescription ?? null,
    partnerNames: distinct(
      lines.flatMap((l) => {
        const name = l.partnerId === null ? undefined : partners.get(l.partnerId);
        return name === undefined ? [] : [name];
      }),
    ),
    accountNames: distinct(linked.map((a) => a.name)),
    accountCodes: distinct(linked.map((a) => a.code)),
  };
}

/** 空白（全角を含む）・全角半角・大文字小文字をそろえる */
const squash = (value: string) => normalizeForSearch(value).replace(/\s+/g, "");

/** 部分一致を許す名前の最短の長さ。これより短い方は完全一致だけ（「AB」が「ABCマート」に当たらないように） */
const PARTIAL_MATCH_MIN_LENGTH = 3;

function partnerMatches(target: string | null, names: readonly string[]): boolean {
  if (target === null) return false;
  const wanted = squash(target);
  if (wanted === "") return false;
  return names.some((name) => {
    const have = squash(name);
    if (have === "") return false;
    if (have === wanted) return true;
    if (Math.min(have.length, wanted.length) < PARTIAL_MATCH_MIN_LENGTH) return false;
    return have.includes(wanted) || wanted.includes(have);
  });
}

export type RankedCandidate<T> = { item: T; reasons: LinkReason[]; recommended: boolean };

const POINTS = { amount: 100, partner: 30, account: 20 } as const;

/**
 * 候補に根拠を付けて並べ直す。点は 金額 100・取引先 30・科目 20 の合計の大きい順で、同点は日数差の小さい順、
 * さらに同じなら元の順（根拠がなければ server が並べた順のまま）。金額が一致し、ほかの根拠も 1 つ以上ある最上位だけを `recommended` にする。
 * `describe` が undefined を返す候補（仕訳の情報が取れない）は金額の根拠だけで並べる
 */
export function rankCandidates<T extends { amountMatches: boolean; daysDiff: number }>(
  items: readonly T[],
  target: { partnerName: string | null; accountCode: string | null },
  describe: (item: T) => Pick<JournalDescription, "partnerNames" | "accountCodes"> | undefined,
): RankedCandidate<T>[] {
  const scored = items.map((item, index) => {
    const facts = describe(item);
    const reasons: LinkReason[] = [];
    if (item.amountMatches) reasons.push("amount");
    if (facts && partnerMatches(target.partnerName, facts.partnerNames)) reasons.push("partner");
    if (facts && target.accountCode !== null && facts.accountCodes.includes(target.accountCode))
      reasons.push("account");
    const score = reasons.reduce((sum, r) => sum + POINTS[r], 0);
    return { item, reasons, score, index };
  });
  scored.sort(
    (a, b) => b.score - a.score || a.item.daysDiff - b.item.daysDiff || a.index - b.index,
  );
  return scored.map(({ item, reasons }, i) => ({
    item,
    reasons,
    recommended: i === 0 && reasons.includes("amount") && reasons.length > 1,
  }));
}
