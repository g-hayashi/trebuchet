import { describe, expect, it } from "vitest";
import {
  buildJournalCandidates,
  CANDIDATE_LIMIT,
  describeJournal,
  type JournalDescription,
  rankCandidates,
  resolveLinkTarget,
} from "@/features/receipts/link-suggestion";

// 証憑の結びつけ先の提案（G4）。点を付けて並べ直すだけの純粋関数

type Item = { id: string; amountMatches: boolean; daysDiff: number };
const item = (id: string, amountMatches: boolean, daysDiff: number): Item => ({
  id,
  amountMatches,
  daysDiff,
});
const facts =
  (table: Record<string, Partial<JournalDescription>>) =>
  (c: Item): JournalDescription => ({
    memo: null,
    partnerNames: [],
    accountNames: [],
    accountCodes: [],
    ...table[c.id],
  });
const none = { partnerName: null, accountCode: null };

describe("resolveLinkTarget", () => {
  const saved = (over: object = {}) => ({
    transactionDate: null,
    amount: null,
    partnerName: null,
    receivedAt: "2026-11-21T01:00:00Z",
    ...over,
  });
  const input = (over: object = {}) => ({
    transactionDate: null,
    amount: null,
    partnerName: null,
    ...over,
  });

  it("入力欄の値を基準にし、なければ保存済みの値", () => {
    const receipt = saved({ transactionDate: "2026-11-02", amount: 500, partnerName: "保存の店" });
    expect(resolveLinkTarget(receipt)).toEqual({
      date: "2026-11-02",
      amount: 500,
      partnerName: "保存の店",
      usesReceivedDate: false,
    });
    expect(
      resolveLinkTarget(
        receipt,
        input({ transactionDate: "2026-11-06", amount: 900, partnerName: "入力の店" }),
      ),
    ).toEqual({
      date: "2026-11-06",
      amount: 900,
      partnerName: "入力の店",
      usesReceivedDate: false,
    });
  });

  it("入力欄の日付が空なら受領日の日本時間の日付（保存済みの日付は使わない）", () => {
    expect(
      resolveLinkTarget(saved({ transactionDate: "2026-11-02" }), input({ amount: 900 })),
    ).toEqual({ date: "2026-11-21", amount: 900, partnerName: null, usesReceivedDate: true });
    expect(resolveLinkTarget(saved())).toEqual({
      date: "2026-11-21",
      amount: null,
      partnerName: null,
      usesReceivedDate: true,
    });
    // 受領日は UTC。日本時間で翌日になる時刻は翌日の日付
    expect(resolveLinkTarget(saved({ receivedAt: "2026-10-20T16:00:00Z" })).date).toBe(
      "2026-10-21",
    );
  });

  it.each([
    "20261-11-06", // 5 桁の年（type=date は 6 桁まで入る）
    "2026-02-30", // 実在しない日
    "2026-13-01",
    "2026-1-6",
    "abc",
  ])("入力欄の日付が正しい YYYY-MM-DD でない（%s）なら受領日を使う", (date) => {
    expect(resolveLinkTarget(saved(), input({ transactionDate: date, amount: 900 }))).toEqual({
      date: "2026-11-21",
      amount: 900,
      partnerName: null,
      usesReceivedDate: true,
    });
  });

  it("うるう日は実在する日として使う", () => {
    expect(resolveLinkTarget(saved(), input({ transactionDate: "2028-02-29" })).date).toBe(
      "2028-02-29",
    );
  });
});

describe("buildJournalCandidates", () => {
  const journal = (
    journalNo: number,
    date: string,
    debit: number,
    status: "active" | "voided" = "active",
  ) => ({
    id: `j${journalNo}`,
    journalNo,
    date,
    status,
    lines: [
      { side: "debit" as const, amount: debit },
      { side: "credit" as const, amount: debit },
    ],
  });
  const target = { date: "2026-11-06", amount: 1100 };

  it("基準日 ± 14 日の取消でない仕訳を、金額一致 → 日数差 → 金額の差 → 仕訳番号で並べる", () => {
    const built = buildJournalCandidates(target, [
      journal(1, "2026-11-20", 1100), // 14 日: 範囲内
      journal(2, "2026-11-21", 1100), // 15 日: 範囲外
      journal(3, "2026-10-23", 1100), // -14 日: 範囲内
      journal(4, "2026-11-06", 1100, "voided"), // 取消
      journal(5, "2026-11-06", 3000),
      journal(6, "2026-11-07", 1200),
      journal(7, "2026-11-07", 1150),
      journal(8, "2026-11-07", 1150),
    ]);
    expect(built.map((c) => [c.journal.journalNo, c.daysDiff, c.amountMatches])).toEqual([
      [1, 14, true],
      [3, 14, true],
      [5, 0, false],
      [7, 1, false],
      [8, 1, false],
      [6, 1, false],
    ]);
    expect(built[0]?.total).toBe(1100);
    expect(built[0]?.journal).toEqual({
      id: "j1",
      journalNo: 1,
      date: "2026-11-20",
      status: "active",
    });
  });

  it("金額が未入力なら一致なしで、日数差 → 仕訳番号。件数は切り詰めない（取引先・科目の評価は呼び出し側）", () => {
    const journals = Array.from({ length: 25 }, (_, i) =>
      journal(i + 1, i < 3 ? "2026-11-06" : "2026-11-07", 1100),
    );
    const built = buildJournalCandidates({ ...target, amount: null }, journals);
    expect(built).toHaveLength(25);
    expect(built.some((c) => c.amountMatches)).toBe(false);
    expect(built.slice(0, 4).map((c) => c.journal.journalNo)).toEqual([1, 2, 3, 4]);
  });

  it("同額の仕訳が 21 件あり、21 件目だけ取引先が一致するとき、評価してから 20 件に絞ると最上位に残る", () => {
    const journals = Array.from({ length: 21 }, (_, i) => journal(i + 1, "2026-11-06", 1100));
    const built = buildJournalCandidates(target, journals);
    expect(built).toHaveLength(21);
    const ranked = rankCandidates(built, { partnerName: "合成の店", accountCode: null }, (c) => ({
      partnerNames: c.journal.journalNo === 21 ? ["合成の店"] : [],
      accountCodes: [],
    })).slice(0, CANDIDATE_LIMIT);
    expect(ranked).toHaveLength(CANDIDATE_LIMIT);
    expect(ranked[0]?.item.journal.journalNo).toBe(21);
    expect(ranked[0]?.recommended).toBe(true);
  });
});

describe("rankCandidates", () => {
  it("根拠がなければ元の順のまま、おすすめも出さない", () => {
    const ranked = rankCandidates([item("a", false, 1), item("b", false, 3)], none, facts({}));
    expect(ranked.map((r) => r.item.id)).toEqual(["a", "b"]);
    expect(ranked.every((r) => r.reasons.length === 0 && !r.recommended)).toBe(true);
  });

  it("金額だけが一致する候補は根拠に出すが、おすすめにはしない", () => {
    const ranked = rankCandidates([item("a", true, 0)], none, facts({}));
    expect(ranked[0]?.reasons).toEqual(["amount"]);
    expect(ranked[0]?.recommended).toBe(false);
  });

  it("取引先の一致は、空白・全角半角・大文字小文字をそろえた部分一致", () => {
    const ranked = rankCandidates(
      [item("a", false, 0), item("b", false, 0), item("c", false, 0)],
      { partnerName: "ＡＢＣ 商店", accountCode: null },
      facts({
        a: { partnerNames: ["abc商店 御中"] },
        b: { partnerNames: ["別の店"] },
        c: { partnerNames: ["abc商店"] },
      }),
    );
    expect(ranked.map((r) => [r.item.id, r.reasons])).toEqual([
      ["a", ["partner"]],
      ["c", ["partner"]],
      ["b", []],
    ]);
  });

  it("科目の一致は、読み取りの科目コードが仕訳の行の科目コードにあること", () => {
    const ranked = rankCandidates(
      [item("a", false, 0), item("b", false, 0)],
      { partnerName: null, accountCode: "6010" },
      facts({ a: { accountCodes: ["1020"] }, b: { accountCodes: ["1020", "6010"] } }),
    );
    expect(ranked.map((r) => [r.item.id, r.reasons])).toEqual([
      ["b", ["account"]],
      ["a", []],
    ]);
  });

  it("金額が一致して他の根拠がある最上位を、おすすめにする", () => {
    const ranked = rankCandidates(
      [item("a", true, 0), item("b", true, 5), item("c", false, 1)],
      { partnerName: "合成の店", accountCode: "6010" },
      facts({
        a: {},
        b: { partnerNames: ["合成の店"], accountCodes: ["6010"] },
        c: { partnerNames: ["合成の店"], accountCodes: ["6010"] },
      }),
    );
    expect(ranked.map((r) => r.item.id)).toEqual(["b", "a", "c"]);
    expect(ranked[0]).toMatchObject({
      reasons: ["amount", "partner", "account"],
      recommended: true,
    });
    expect(ranked.slice(1).some((r) => r.recommended)).toBe(false);
  });

  it("根拠が同じなら日数差の小さい順（同じなら元の順）", () => {
    const ranked = rankCandidates(
      [item("a", false, 4), item("b", false, 1), item("c", false, 1)],
      { partnerName: "店", accountCode: null },
      facts({
        a: { partnerNames: ["店"] },
        b: { partnerNames: ["店"] },
        c: { partnerNames: ["店"] },
      }),
    );
    expect(ranked.map((r) => r.item.id)).toEqual(["b", "c", "a"]);
  });

  it("仕訳の情報が取れなければ（undefined）金額の根拠だけで並べる", () => {
    const ranked = rankCandidates(
      [item("a", false, 0), item("b", true, 2)],
      { partnerName: "店", accountCode: "6010" },
      () => undefined,
    );
    expect(ranked.map((r) => [r.item.id, r.reasons, r.recommended])).toEqual([
      ["b", ["amount"], false],
      ["a", [], false],
    ]);
  });

  it("正規化した後の短い方が 3 文字未満なら、完全一致だけを一致にする", () => {
    const ranked = rankCandidates(
      [item("a", false, 0), item("b", false, 0), item("c", false, 0), item("d", false, 0)],
      { partnerName: "ＡＢ", accountCode: null },
      facts({
        a: { partnerNames: ["ABCマート"] },
        b: { partnerNames: ["XAB商事"] },
        c: { partnerNames: ["ab"] },
        d: { partnerNames: ["A B"] },
      }),
    );
    expect(ranked.map((r) => [r.item.id, r.reasons])).toEqual([
      ["c", ["partner"]],
      ["d", ["partner"]],
      ["a", []],
      ["b", []],
    ]);
    // 短い名前が仕訳の側のときも同じ
    const reverse = rankCandidates(
      [item("a", false, 0)],
      { partnerName: "ABCマート", accountCode: null },
      facts({ a: { partnerNames: ["AB"] } }),
    );
    expect(reverse[0]?.reasons).toEqual([]);
  });

  it("空の取引先名は一致にしない", () => {
    const ranked = rankCandidates(
      [item("a", false, 0)],
      { partnerName: "  ", accountCode: null },
      facts({ a: { partnerNames: ["店"] } }),
    );
    expect(ranked[0]?.reasons).toEqual([]);
  });
});

describe("describeJournal", () => {
  const accounts = new Map([
    ["acc-1", { code: "6010", name: "消耗品費" }],
    ["acc-2", { code: "1020", name: "普通預金" }],
  ]);
  const partners = new Map([["p-1", "合成の店"]]);
  const line = (
    side: "debit" | "credit",
    accountId: string,
    over: { partnerId?: string | null; description?: string | null } = {},
  ) => ({ side, accountId, partnerId: null, description: null, ...over });

  it("摘要は memo、なければ最初に説明のある行。取引先・科目は重複を除く", () => {
    expect(
      describeJournal(
        {
          memo: null,
          lines: [
            line("debit", "acc-1", { partnerId: "p-1", description: "" }),
            line("debit", "acc-1", { description: "文具" }),
            line("credit", "acc-2", { partnerId: "p-1" }),
          ],
        },
        accounts,
        partners,
      ),
    ).toEqual({
      memo: "文具",
      partnerNames: ["合成の店"],
      accountNames: ["消耗品費", "普通預金"],
      accountCodes: ["6010", "1020"],
    });
    expect(
      describeJournal({ memo: "コピー用紙", lines: [line("debit", "acc-1")] }, accounts, partners)
        .memo,
    ).toBe("コピー用紙");
  });

  it("引けない科目・取引先は飛ばす", () => {
    expect(
      describeJournal(
        { memo: null, lines: [line("debit", "zzz", { partnerId: "zzz" })] },
        accounts,
        partners,
      ),
    ).toEqual({ memo: null, partnerNames: [], accountNames: [], accountCodes: [] });
  });
});
