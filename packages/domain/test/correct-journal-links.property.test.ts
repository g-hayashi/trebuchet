import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { LineLink } from "../src/ports.ts";
import type { JournalDraft, JournalLine, LineDraft, Side } from "../src/types.ts";
import { correctJournal } from "../src/usecases/correct-journal.ts";
import { setupLedger } from "./ledger-fixture.ts";

/** 006 INV-43・44: 明細と結びついた仕訳の訂正で、結びつきが参照する行の ID を引き継ぐ */

const ACTIVE_MESSAGE =
  "明細と結びついた行の貸借・勘定科目・補助科目・金額は訂正で変えられません。結びつきを外すか、仕訳を取り消して明細から登録し直してください";
const REVOKED_MESSAGE = "明細と結びついたことのある行は削除できません";

/** 普通預金に補助科目を 2 つ足した事業（補助科目の違いも区別されることを確かめる） */
function setup() {
  const f = setupLedger();
  const bank = f.accountId("普通預金");
  for (const name of ["A銀行", "B銀行"]) {
    f.masters.insertSubAccount({ id: `sub-${name}`, accountId: bank, name, isActive: true });
  }
  /** 科目と補助科目の組（添字で選ぶ） */
  const targets: { accountId: string; subAccountId?: string }[] = [
    { accountId: bank },
    { accountId: bank, subAccountId: "sub-A銀行" },
    { accountId: bank, subAccountId: "sub-B銀行" },
    { accountId: f.accountId("地代家賃") },
    { accountId: f.accountId("消耗品費") },
  ];
  return { ...f, targets };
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
  links: fc.array(fc.constantFrom<"none" | "active" | "revoked">("none", "active", "revoked"), {
    minLength: 6,
    maxLength: 6,
  }),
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

const keyOf = (l: Pick<JournalLine, "side" | "accountId" | "subAccountId" | "amount">) =>
  `${l.side}|${l.accountId}|${l.subAccountId ?? ""}|${l.amount}`;
const draftKey = (l: LineDraft) => keyOf({ ...l, subAccountId: l.subAccountId ?? null });

describe("INV-44: 明細と結びついた仕訳の訂正", () => {
  it("有効な結びつきの行は貸借・科目・補助科目・金額が同じ行に、失効済みは残りの行に引き継ぐ。足りなければ何も書かずに拒否する", () => {
    fc.assert(
      fc.property(scenarioArb, (s) => {
        const f = setup();
        const original = f.create({ date: "2026-10-31", memo: "元", lines: toLines(f, s.pairs) });
        const links: LineLink[] = original.lines.flatMap((l, i) => {
          const state = s.links[i] ?? "none";
          return state === "none" ? [] : [{ lineId: l.id, active: state === "active" }];
        });
        f.ledger.setLineLinks(original.id, links);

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
        const lines = toLines(f, pairs)
          .map((l, i) => ({ l, k: s.order[i] ?? 0 }))
          .sort((a, b) => a.k - b.k)
          .map(({ l }) => l);
        const draft: JournalDraft = { date: "2026-10-31", memo: "訂正", lines };

        const before = f.ledger.getJournal(original.id);
        const auditCount = f.ledger.audits.length;
        const result = correctJournal(f.deps, original.id, {
          ...draft,
          reason: "誤り",
          version: 1,
        });

        // 期待: 有効な行は同じキーの行の数が足り、結びつきの行の総数が訂正後の行の数以下なら成功
        const activeIds = new Set(links.filter((l) => l.active).map((l) => l.lineId));
        const linkedIds = new Set(links.map((l) => l.lineId));
        const activeOld = original.lines.filter((l) => activeIds.has(l.id));
        const count = (keys: string[], k: string) => keys.filter((x) => x === k).length;
        const oldKeys = activeOld.map(keyOf);
        const newKeys = lines.map(draftKey);
        const activeFits = oldKeys.every((k) => count(oldKeys, k) <= count(newKeys, k));
        const totalFits = linkedIds.size <= lines.length;

        if (result.ok) {
          expect(activeFits && totalFits).toBe(true);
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
        } else {
          expect(result.error).toMatchObject({
            code: "VALIDATION",
            message: activeFits ? REVOKED_MESSAGE : ACTIVE_MESSAGE,
            details: { field: "lines" },
          });
          expect(activeFits && totalFits).toBe(false);
          expect(f.ledger.getJournal(original.id)).toEqual(before);
          expect(f.ledger.audits.length).toBe(auditCount);
        }
      }),
    );
  });
});

describe("INV-44: 引き継ぐ先の選び方", () => {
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
    f.ledger.setLineLinks(j.id, [{ lineId: linked, active: true }]);
    const r = correct(f, j.id, [
      { side: "debit", accountId: rent, amount: 2_000 },
      { side: "credit", accountId: bank, amount: 1_000, description: "a" },
      { side: "credit", accountId: bank, amount: 1_000, description: "b" },
    ]);
    expect(r.ok && r.value.lines.find((l) => l.id === linked)?.description).toBe("b");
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
    f.ledger.setLineLinks(j.id, [
      { lineId: revoked ?? "", active: false },
      { lineId: active ?? "", active: true },
    ]);
    const r = correct(f, j.id, [
      { side: "debit", accountId: supplies, amount: 3_000 },
      { side: "debit", accountId: rent, amount: 1_000 },
      { side: "credit", accountId: bank, amount: 2_000 },
      { side: "credit", accountId: bank, amount: 1_000 },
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
      amount: 2_000,
    });
  });

  it("同じ行に有効と失効の結びつきがあれば有効として扱う", () => {
    const f = setup();
    const j = f.create(f.sale(1_000));
    const credit = j.lines[1]?.id ?? "";
    f.ledger.setLineLinks(j.id, [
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
