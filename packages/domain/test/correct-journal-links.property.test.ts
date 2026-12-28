import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { LineLink } from "../src/ports.ts";
import type { JournalDraft, LineDraft, Side, TaxCategoryCode, ValidLine } from "../src/types.ts";
import { correctJournal } from "../src/usecases/correct-journal.ts";
import { fakeStatementUnitOfWork, InMemoryStatementStore } from "./fakes.ts";
import { setupLedger } from "./ledger-fixture.ts";
import { NOW } from "./test-dates.ts";

/** 006 INV-43・44: 明細と結びついた仕訳の訂正で、結びつきが参照する行の ID を引き継ぐ */

const ACTIVE_MESSAGE =
  "明細と結びついた行の貸借・勘定科目・補助科目・金額は訂正で変えられません。結びつきを外すか、仕訳を取り消して明細から登録し直してください";
const BALANCE_MESSAGE =
  "明細と結びついた口座（勘定科目・補助科目）の合計額は訂正で変えられません。結びつきを外すか、仕訳を取り消して明細から登録し直してください";
const REVOKED_MESSAGE =
  "明細と結びついたことのある行（結びつきを外した行を含む）の数より、行を少なくできません。行数を保って直すか、仕訳を取り消して登録し直してください";

const TAGS = ["tag-1", "tag-2"] as const;

/**
 * 普通預金に補助科目を 2 つ、タグを 2 つ足した事業（補助科目・タグの違いも区別されることを確かめる）。
 * 帳簿の結びつきは偽物の明細のストアの `state.links` から読む（`fakeStatementUnitOfWork` がつなぐ）
 */
function setup() {
  const f = setupLedger();
  const bank = f.accountId("普通預金");
  for (const name of ["A銀行", "B銀行"]) {
    f.masters.insertSubAccount({ id: `sub-${name}`, accountId: bank, name, isActive: true });
  }
  for (const id of TAGS) f.masters.insertTag({ id, name: id });
  const statements = new InMemoryStatementStore();
  fakeStatementUnitOfWork(f.ledger, f.masters, statements);
  /** 仕訳の行に明細の結びつきを置く（active でなければ失効済み） */
  const linkLines = (journalId: string, links: readonly LineLink[]) => {
    for (const l of links) {
      const n = statements.state.links.length + 1;
      statements.state.links.push({
        id: `link-${n}`,
        statementId: `statement-${n}`,
        journalId,
        journalLineId: l.lineId,
        kind: "matched",
        createdAt: NOW,
        revokedAt: l.active ? null : NOW,
        revokedReason: l.active ? null : "外した",
      });
    }
  };
  /** 科目と補助科目の組（添字で選ぶ） */
  const targets: { accountId: string; subAccountId?: string }[] = [
    { accountId: bank },
    { accountId: bank, subAccountId: "sub-A銀行" },
    { accountId: bank, subAccountId: "sub-B銀行" },
    { accountId: f.accountId("地代家賃") },
    { accountId: f.accountId("消耗品費") },
  ];
  return { ...f, targets, linkLines };
}
type Fixture = ReturnType<typeof setup>;

type LineSpec = { target: number; description: string | undefined };
type PairSpec = { debit: LineSpec; credit: LineSpec; amount: number };

const lineSpecArb = fc.record({
  target: fc.nat({ max: 4 }),
  description: fc.constantFrom(undefined, "a", "b"),
});
const amountArb = fc.constantFrom(1_000, 2_000, 3_000);
const pairArb = fc.record({ debit: lineSpecArb, credit: lineSpecArb, amount: amountArb });
const linkStateArb = fc.constantFrom<"none" | "active" | "revoked">("none", "active", "revoked");

/** 元の対の訂正のしかた */
type PairEdit = "keep" | "drop" | "amount" | "debitTarget" | "creditTarget" | "description";
const pairEditArb = fc.constantFrom<PairEdit>(
  "keep",
  "keep",
  "drop",
  "amount",
  "debitTarget",
  "creditTarget",
  "description",
);

const scenarioArb = fc.record({
  pairs: fc.array(pairArb, { minLength: 1, maxLength: 3 }),
  links: fc.array(linkStateArb, { minLength: 6, maxLength: 6 }),
  edits: fc.array(
    fc.record({
      edit: pairEditArb,
      amount: amountArb,
      target: fc.nat({ max: 4 }),
      description: fc.constantFrom(undefined, "a", "b"),
    }),
    { minLength: 3, maxLength: 3 },
  ),
  added: fc.array(pairArb, { maxLength: 2 }),
  /** 訂正後の行の並び（並べ替えのキー） */
  order: fc.array(fc.nat(), { minLength: 12, maxLength: 12 }),
});

function toLines(f: Fixture, pairs: readonly PairSpec[]): LineDraft[] {
  const line = (side: Side, spec: LineSpec, amount: number): LineDraft => ({
    side,
    ...f.targets[spec.target],
    accountId: f.targets[spec.target]?.accountId ?? "",
    amount,
    ...(spec.description === undefined ? {} : { description: spec.description }),
  });
  return pairs.flatMap((p) => [
    line("debit", p.debit, p.amount),
    line("credit", p.credit, p.amount),
  ]);
}

/** 並べ替えのキーの順に並べる */
const shuffle = <T>(items: readonly T[], order: readonly number[]): T[] =>
  items
    .map((item, i) => ({ item, k: order[i] ?? 0 }))
    .sort((a, b) => a.k - b.k)
    .map(({ item }) => item);

type KeyFields = {
  side: Side;
  accountId: string;
  subAccountId?: string | null | undefined;
  amount: number;
};
const keyOf = (l: KeyFields) => `${l.side}|${l.accountId}|${l.subAccountId ?? ""}|${l.amount}`;
const accountOf = (l: KeyFields) => `${l.accountId}|${l.subAccountId ?? ""}`;
/** 口座（科目・補助科目）の差引（借方 − 貸方）の合計 */
const balanceOf = (lines: readonly KeyFields[], account: string) =>
  lines
    .filter((l) => accountOf(l) === account)
    .reduce((sum, l) => sum + (l.side === "debit" ? l.amount : -l.amount), 0);

describe("INV-44: 明細と結びついた仕訳の訂正", () => {
  it("有効な結びつきの行は貸借・科目・補助科目・金額が同じ行に、失効済みは残りの行に引き継ぐ。有効な結びつきの口座の合計は変えられない。だめなら何も書かずに拒否する", () => {
    fc.assert(
      fc.property(scenarioArb, (s) => {
        const f = setup();
        const original = f.create({ date: "2026-10-31", memo: "元", lines: toLines(f, s.pairs) });
        const links: LineLink[] = original.lines.flatMap((l, i) => {
          const state = s.links[i] ?? "none";
          return state === "none" ? [] : [{ lineId: l.id, active: state === "active" }];
        });
        f.linkLines(original.id, links);

        const edited = s.pairs.flatMap((p, i): PairSpec[] => {
          const e = s.edits[i];
          if (e === undefined) return [p];
          switch (e.edit) {
            case "drop":
              return [];
            case "amount":
              return [{ ...p, amount: e.amount }];
            case "debitTarget":
              return [{ ...p, debit: { ...p.debit, target: e.target } }];
            case "creditTarget":
              return [{ ...p, credit: { ...p.credit, target: e.target } }];
            case "description":
              return [{ ...p, credit: { ...p.credit, description: e.description } }];
            default:
              return [p];
          }
        });
        const pairs = [...edited, ...s.added];
        if (pairs.length === 0) return; // 行のない仕訳は検証で拒否される（ここで確かめることではない）
        const lines = shuffle(toLines(f, pairs), s.order);
        const draft: JournalDraft = { date: "2026-10-31", memo: "訂正", lines };

        const before = f.ledger.getJournal(original.id);
        const auditCount = f.ledger.audits.length;
        const result = correctJournal(f.deps, original.id, {
          ...draft,
          reason: "誤り",
          version: 1,
        });

        // 期待: 有効な行は同じキーの行の数が足り、有効な行の口座の合計が同じで、
        // 結びつきの行の総数が訂正後の行の数以下なら成功
        const activeIds = new Set(links.filter((l) => l.active).map((l) => l.lineId));
        const linkedIds = new Set(links.map((l) => l.lineId));
        const activeOld = original.lines.filter((l) => activeIds.has(l.id));
        const count = (keys: string[], k: string) => keys.filter((x) => x === k).length;
        const oldKeys = activeOld.map(keyOf);
        const newKeys = lines.map(keyOf);
        const activeFits = oldKeys.every((k) => count(oldKeys, k) <= count(newKeys, k));
        const activeAccounts = [...new Set(activeOld.map(accountOf))];
        const balanceKept = activeAccounts.every(
          (a) => balanceOf(original.lines, a) === balanceOf(lines, a),
        );
        const totalFits = linkedIds.size <= lines.length;
        const expectedMessage = !activeFits
          ? ACTIVE_MESSAGE
          : !balanceKept
            ? BALANCE_MESSAGE
            : !totalFits
              ? REVOKED_MESSAGE
              : undefined;

        if (result.ok) {
          expect(expectedMessage).toBeUndefined();
          const after = result.value;
          const ids = after.lines.map((l) => l.id);
          expect(new Set(ids).size).toBe(ids.length);
          // 元の行の ID が残るのは結びつきの行だけで、結びつきの行はすべて残る
          const kept = original.lines.map((l) => l.id).filter((id) => ids.includes(id));
          expect(new Set(kept)).toEqual(linkedIds);
          for (const old of activeOld) {
            const now = after.lines.find((l) => l.id === old.id);
            expect(now && keyOf(now)).toBe(keyOf(old));
          }
          for (const a of activeAccounts) {
            expect(balanceOf(after.lines, a)).toBe(balanceOf(original.lines, a));
          }
        } else {
          expect(result.error).toMatchObject({
            code: "VALIDATION",
            message: expectedMessage,
            details: { field: "lines" },
          });
          expect(f.ledger.getJournal(original.id)).toEqual(before);
          expect(f.ledger.audits.length).toBe(auditCount);
        }
      }),
    );
  });

  /** 行の全項目（タグは集合として比べる） */
  const fullKey = (l: ValidLine) =>
    JSON.stringify([
      keyOf(l),
      l.partnerId,
      l.description,
      l.taxCategory,
      [...new Set(l.tagIds)].sort(),
    ]);
  const lineArb = fc.record({
    side: fc.constantFrom<Side>("debit", "credit"),
    target: fc.nat({ max: 4 }),
    description: fc.constantFrom(undefined, "a"),
    taxCategory: fc.constantFrom<TaxCategoryCode | undefined>(
      undefined,
      "OUT_OF_SCOPE",
      "PURCHASE_10",
    ),
    tagIds: fc.constantFrom<string[]>([], ["tag-1"], ["tag-1", "tag-2"]),
  });

  it("行を並べ替えるだけの訂正（タグの順は問わない）では、結びつきは全項目が同じ行を指す", () => {
    fc.assert(
      fc.property(
        fc.array(lineArb, { minLength: 1, maxLength: 3 }),
        fc.array(linkStateArb, { minLength: 6, maxLength: 6 }),
        fc.array(fc.nat(), { minLength: 6, maxLength: 6 }),
        fc.array(fc.boolean(), { minLength: 6, maxLength: 6 }),
        (specs, linkStates, order, reverseTags) => {
          const f = setup();
          // 同じ形の行を貸借反対にも置いて釣り合わせる（金額は全部同じ）
          const one = specs.map(
            (s): LineDraft => ({
              side: s.side,
              ...f.targets[s.target],
              accountId: f.targets[s.target]?.accountId ?? "",
              amount: 1_000,
              ...(s.description === undefined ? {} : { description: s.description }),
              ...(s.taxCategory === undefined ? {} : { taxCategory: s.taxCategory }),
              tagIds: s.tagIds,
            }),
          );
          const mirrored = one.map(
            (l): LineDraft => ({ ...l, side: l.side === "debit" ? "credit" : "debit" }),
          );
          const original = f.create({ date: "2026-10-31", lines: [...one, ...mirrored] });
          const links: LineLink[] = original.lines.flatMap((l, i) => {
            const state = linkStates[i] ?? "none";
            return state === "none" ? [] : [{ lineId: l.id, active: state === "active" }];
          });
          f.linkLines(original.id, links);

          const reordered = shuffle(
            original.lines.map(
              (l, i): LineDraft => ({
                side: l.side,
                accountId: l.accountId,
                ...(l.subAccountId === null ? {} : { subAccountId: l.subAccountId }),
                amount: l.amount,
                ...(l.description === null ? {} : { description: l.description }),
                taxCategory: l.taxCategory,
                tagIds: reverseTags[i] === true ? [...l.tagIds].reverse() : l.tagIds,
              }),
            ),
            order,
          );
          const r = correctJournal(f.deps, original.id, {
            date: "2026-10-31",
            lines: reordered,
            reason: "並べ替え",
            version: 1,
          });
          if (!r.ok) throw new Error(JSON.stringify(r.error));
          for (const link of links) {
            const old = original.lines.find((l) => l.id === link.lineId);
            const now = r.value.lines.find((l) => l.id === link.lineId);
            expect(now && fullKey(now)).toBe(old && fullKey(old));
          }
        },
      ),
    );
  });
});

describe("INV-44: 引き継ぐ先の選び方と口座の合計", () => {
  const correct = (f: Fixture, id: string, lines: LineDraft[]) =>
    correctJournal(f.deps, id, {
      date: "2026-10-31",
      memo: "訂正",
      lines,
      reason: "誤り",
      version: 1,
    });

  it("有効な結びつきは、同じキーの行のうち取引先・摘要も同じ行を選ぶ", () => {
    const f = setup();
    const bank = f.accountId("普通預金");
    const rent = f.accountId("地代家賃");
    const j = f.create({
      date: "2026-10-31",
      lines: [
        { side: "debit", accountId: rent, amount: 2_000 },
        { side: "credit", accountId: bank, amount: 1_000, description: "b" },
        { side: "credit", accountId: bank, amount: 1_000, description: "a" },
      ],
    });
    const linked = j.lines[1]?.id ?? "";
    f.linkLines(j.id, [{ lineId: linked, active: true }]);
    const r = correct(f, j.id, [
      { side: "debit", accountId: rent, amount: 2_000 },
      { side: "credit", accountId: bank, amount: 1_000, description: "a" },
      { side: "credit", accountId: bank, amount: 1_000, description: "b" },
    ]);
    expect(r.ok && r.value.lines.find((l) => l.id === linked)?.description).toBe("b");
  });

  it("同額・同科目で税区分だけ、タグだけが違う 2 行を並べ替えても、結びつきは同じ税区分・タグの行を指す", () => {
    const f = setup();
    const bank = f.accountId("普通預金");
    const rent = f.accountId("地代家賃");
    const j = f.create({
      date: "2026-10-31",
      lines: [
        { side: "debit", accountId: rent, amount: 1_000, taxCategory: "PURCHASE_10" },
        { side: "debit", accountId: rent, amount: 1_000, taxCategory: "OUT_OF_SCOPE" },
        { side: "credit", accountId: bank, amount: 1_000, tagIds: ["tag-1", "tag-2"] },
        { side: "credit", accountId: bank, amount: 1_000 },
      ],
    });
    const [taxed, outOfScope, tagged, untagged] = j.lines.map((l) => l.id);
    f.linkLines(j.id, [
      { lineId: taxed ?? "", active: false },
      { lineId: tagged ?? "", active: true },
    ]);
    const r = correct(f, j.id, [
      { side: "debit", accountId: rent, amount: 1_000, taxCategory: "OUT_OF_SCOPE" },
      { side: "debit", accountId: rent, amount: 1_000, taxCategory: "PURCHASE_10" },
      { side: "credit", accountId: bank, amount: 1_000 },
      { side: "credit", accountId: bank, amount: 1_000, tagIds: ["tag-2", "tag-1"] },
    ]);
    if (!r.ok) throw new Error(r.error.message);
    const byId = (id: string | undefined) => r.value.lines.find((l) => l.id === id);
    expect(byId(taxed)?.taxCategory).toBe("PURCHASE_10");
    expect(byId(tagged)?.tagIds).toEqual(["tag-2", "tag-1"]);
    expect([outOfScope, untagged].every((id) => byId(id) === undefined)).toBe(true);
  });

  it("出金 1,200 を銀行 700＋500 で結んだ仕訳で、結びついていない 500 の行と相手の行を 100 ずつ増やす訂正は拒否（口座の合計が変わる）", () => {
    const f = setup();
    const bank = f.accountId("普通預金");
    const supplies = f.accountId("消耗品費");
    const j = f.create({
      date: "2026-10-31",
      lines: [
        { side: "debit", accountId: supplies, amount: 1_200 },
        { side: "credit", accountId: bank, amount: 700 },
        { side: "credit", accountId: bank, amount: 500 },
      ],
    });
    f.linkLines(j.id, [{ lineId: j.lines[1]?.id ?? "", active: true }]);
    const before = f.ledger.getJournal(j.id);
    const r = correct(f, j.id, [
      { side: "debit", accountId: supplies, amount: 1_300 },
      { side: "credit", accountId: bank, amount: 700 },
      { side: "credit", accountId: bank, amount: 600 },
    ]);
    expect(!r.ok && r.error).toMatchObject({
      code: "VALIDATION",
      message: BALANCE_MESSAGE,
      details: { field: "lines" },
    });
    expect(f.ledger.getJournal(j.id)).toEqual(before);
    expect(f.ledger.audits.filter((a) => a.action === "correct")).toEqual([]);
  });

  it("有効な結びつきを先に割り当て、失効済みは残りの行のうち近い行へ（有効な行が借方へ移らない）", () => {
    const f = setup();
    const bank = f.accountId("普通預金");
    const rent = f.accountId("地代家賃");
    const supplies = f.accountId("消耗品費");
    const j = f.create({
      date: "2026-10-31",
      lines: [
        { side: "debit", accountId: rent, amount: 2_000 },
        { side: "credit", accountId: bank, amount: 1_000 },
        { side: "credit", accountId: bank, amount: 1_000 },
      ],
    });
    const [, revoked, active] = j.lines.map((l) => l.id);
    f.linkLines(j.id, [
      { lineId: revoked ?? "", active: false },
      { lineId: active ?? "", active: true },
    ]);
    // 普通預金の合計（貸方 2,000）は変えない
    const r = correct(f, j.id, [
      { side: "debit", accountId: supplies, amount: 2_000 },
      { side: "debit", accountId: rent, amount: 1_000 },
      { side: "credit", accountId: bank, amount: 1_500 },
      { side: "credit", accountId: bank, amount: 1_000 },
      { side: "debit", accountId: bank, amount: 500 },
      { side: "credit", accountId: supplies, amount: 1_000 },
    ]);
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value.lines.find((l) => l.id === active)).toMatchObject({
      side: "credit",
      amount: 1_000,
      lineNo: 4,
    });
    // 失効済みは、同じ貸借・科目・補助科目（金額は違う）の行へ
    expect(r.value.lines.find((l) => l.id === revoked)).toMatchObject({
      side: "credit",
      amount: 1_500,
    });
  });

  it("同じ行に有効と失効の結びつきがあれば有効として扱う", () => {
    const f = setup();
    const j = f.create(f.sale(1_000));
    const credit = j.lines[1]?.id ?? "";
    f.linkLines(j.id, [
      { lineId: credit, active: false },
      { lineId: credit, active: true },
    ]);
    expect(f.ledger.lineLinks(j.id)).toEqual([{ lineId: credit, active: true }]);
    const r = correct(f, j.id, [
      f.line("debit", "売掛金", 2_000),
      f.line("credit", "売上高", 2_000),
    ]);
    expect(!r.ok && r.error.message).toBe(ACTIVE_MESSAGE);
  });
});
