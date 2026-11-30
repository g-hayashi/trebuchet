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

/** 候補の基準日。取引年月日、なければ受領日 */
export function receiptBaseDate(receipt: {
  transactionDate: string | null;
  receivedAt: string;
}): string {
  return receipt.transactionDate ?? tokyoDate(receipt.receivedAt);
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

function partnerMatches(target: string | null, names: readonly string[]): boolean {
  if (target === null) return false;
  const wanted = squash(target);
  if (wanted === "") return false;
  return names.some((name) => {
    const have = squash(name);
    return have !== "" && (have.includes(wanted) || wanted.includes(have));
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
