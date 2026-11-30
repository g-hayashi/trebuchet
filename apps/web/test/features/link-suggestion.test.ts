import { describe, expect, it } from "vitest";
import {
  describeJournal,
  type JournalDescription,
  rankCandidates,
  receiptBaseDate,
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

describe("receiptBaseDate", () => {
  it("取引年月日があればそれ、なければ受領日の日本時間の日付", () => {
    expect(
      receiptBaseDate({ transactionDate: "2026-10-01", receivedAt: "2026-10-20T09:00:00Z" }),
    ).toBe("2026-10-01");
    expect(receiptBaseDate({ transactionDate: null, receivedAt: "2026-10-20T09:00:00Z" })).toBe(
      "2026-10-20",
    );
    expect(receiptBaseDate({ transactionDate: null, receivedAt: "2026-10-20T16:00:00Z" })).toBe(
      "2026-10-21",
    );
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
