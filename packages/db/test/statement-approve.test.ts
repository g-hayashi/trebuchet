import { randomUUIDv7 } from "node:crypto";
import {
  acknowledgeChange,
  approveBulk,
  approveCandidate,
  buildCandidates,
  commitStatementRows,
  correctJournal,
  createJournal,
  excludeStatement,
  type JournalDraft,
  listStatements,
  type Result,
  type StatementRow,
  type StatementStore,
  type StatementUnitOfWork,
  saveStatementAccount,
  type TenantTx,
  unexcludeStatement,
  unlinkStatement,
  voidJournal,
} from "@trebuchet/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DrizzleLedgerRepository } from "../src/ledger-repository.ts";
import { DrizzleMasterRepository } from "../src/master-repository.ts";
import { createStatementUnitOfWork, DrizzleStatementStore } from "../src/statement-repository.ts";
import { openTenant, type TenantDb } from "../src/tenant-store.ts";
import {
  accountIdOf,
  codeOf,
  createTestEntity,
  statementIdOf,
  type TempDataDir,
  testClock,
  testIds,
  unwrap,
  useTempDataDir,
} from "../src/testing.ts";

// 006 T015（INV-47 の承認の側、INV-43）。承認の永続化を実 DB で確かめる:
// 障害の注入での全部か無か、部分 UNIQUE、除外・確認・取消の往復

let tmp: TempDataDir;
let db: TenantDb;
let masters: DrizzleMasterRepository;
let ledger: DrizzleLedgerRepository;
let store: DrizzleStatementStore;

const ids = testIds();
const clock = testClock();

beforeEach(() => {
  tmp = useTempDataDir("statement-approve");
  db = openTenant(createTestEntity().id);
  masters = new DrizzleMasterRepository(db);
  ledger = new DrizzleLedgerRepository(db);
  store = new DrizzleStatementStore(db);
});
afterEach(() => tmp.cleanup());

const count = (table: string) =>
  (db.$client.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

const deps = (uow: StatementUnitOfWork = createStatementUnitOfWork(db)) => ({ uow, ids, clock });
const bank = () => accountIdOf(masters, "普通預金");
const payable = () => accountIdOf(masters, "未払金");
const rent = () => accountIdOf(masters, "地代家賃");

const mapAccount = (name: string, over: Record<string, unknown> = {}) =>
  unwrap(
    saveStatementAccount(deps(), name, {
      usage: "business",
      kind: "bank",
      accountId: bank(),
      ...over,
    } as never),
  );

let shaSeq = 0;
const importRows = (rows: StatementRow[]) => {
  shaSeq += 1;
  const sha256 = shaSeq.toString(16).padStart(64, "0");
  unwrap(
    commitStatementRows(deps(), {
      origin: "paste",
      rows,
      unreadable: [],
      sha256,
      expected: { inputSha256: sha256, countNew: rows.length },
    }),
  );
};
const row = (over: Partial<StatementRow> = {}): StatementRow => ({
  accountName: "サンプル銀行",
  date: "2026-10-10",
  content: "ショップ001",
  amount: -1200,
  transferFlag: false,
  ...over,
});
const statusOf = (id: string) => unwrap(listStatements(deps())).find((v) => v.id === id)?.status;
const rentDraft = (date = "2026-10-12", amount = 80_000): JournalDraft => ({
  date,
  memo: "家賃",
  lines: [
    { side: "debit", accountId: rent(), amount },
    { side: "credit", accountId: bank(), amount },
  ],
});

/** 既存の仕訳（出所 recurring）を 1 件作る */
const addJournal = (draft: JournalDraft) =>
  unwrap(createJournal({ ledger, masters, ids, clock }, draft, { source: "recurring" })).journal;

/** 書き込みを数え、`failAt` 回目の直前に例外を投げる UnitOfWork（db の実装を包む） */
const WRITE_METHOD =
  /^(insert|upsert|append|replace|void|mark|update|delete|revoke|set|save|acknowledge)/;
class FaultInjectingUow implements StatementUnitOfWork {
  failAt: number | null = null;
  writes = 0;
  private readonly inner = createStatementUnitOfWork(db);

  run<T>(fn: (tx: TenantTx<{ statements: StatementStore }>) => Result<T>): Result<T> {
    this.writes = 0;
    return this.inner.run((tx) =>
      fn({
        ledger: this.wrap(tx.ledger),
        masters: this.wrap(tx.masters),
        statements: this.wrap(tx.statements),
      }),
    );
  }

  private wrap<T extends object>(target: T): T {
    return new Proxy(target, {
      get: (t, prop) => {
        const value: unknown = Reflect.get(t, prop, t);
        if (typeof value !== "function" || typeof prop !== "string") return value;
        const method = value as (...args: unknown[]) => unknown;
        if (prop === "transaction") {
          return (fn: (tx: object) => unknown) => method.call(t, (tx: object) => fn(this.wrap(tx)));
        }
        if (!WRITE_METHOD.test(prop)) return method.bind(t);
        return (...args: unknown[]) => {
          this.writes += 1;
          if (this.failAt !== null && this.writes === this.failAt) {
            throw new Error(`injected failure at write #${this.writes} (${prop})`);
          }
          return method.apply(t, args);
        };
      },
    });
  }
}

const TABLES = [
  "journals",
  "journal_lines",
  "audit_log",
  "statement_links",
  "statement_audit_log",
  "statements",
] as const;
const snapshot = () => ({
  counts: TABLES.map((t) => count(t)),
  links: db.$client
    .prepare("SELECT id, revoked_at, revoked_reason FROM statement_links ORDER BY rowid")
    .all(),
});

/** `failAt` を 1, 2, ... と増やして承認し、失敗のたびに全部巻き戻ることを確かめる。成功したら終わる */
function sweepFailures(
  uow: FaultInjectingUow,
  approve: () => Result<unknown>,
  after: () => void,
): number {
  for (let failAt = 1; failAt < 40; failAt++) {
    const before = snapshot();
    uow.failAt = failAt;
    let thrown = false;
    let result: Result<unknown> | undefined;
    try {
      result = approve();
    } catch {
      thrown = true;
    }
    uow.failAt = null;
    if (!thrown && result?.ok === true) {
      after();
      return failAt;
    }
    expect(snapshot()).toEqual(before);
  }
  throw new Error("成功しなかった");
}

describe("approveCandidate の永続化（実 DB）", () => {
  it("承認すると仕訳・結びつき・監査が書かれ、明細は registered。仕訳を取り消すと unprocessed に戻る", () => {
    mapAccount("サンプル銀行");
    importRows([row({ content: "家賃", amount: -80_000 })]);
    const id = statementIdOf(store, "家賃");
    const r = unwrap(approveCandidate(deps(), id, { draft: rentDraft() }));
    expect(r.journal?.source).toBe("statement");
    expect(count("journals")).toBe(1);
    const links = store.listStatementLinks();
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ statementId: id, kind: "created", revokedAt: null });
    expect(count("statement_audit_log")).toBeGreaterThan(1); // 取込の監査 + 結びつきの作成
    expect(statusOf(id)).toBe("registered");

    const j = ledger.getJournal(r.journal?.id ?? "");
    unwrap(
      voidJournal({ ledger, masters, ids, clock }, j?.id ?? "", {
        reason: "取消",
        version: j?.version ?? 1,
      }),
    );
    expect(statusOf(id)).toBe("unprocessed");
    // 再承認で、古い結びつきが失効し、有効な結びつきは 1 件
    unwrap(approveCandidate(deps(), id, { draft: rentDraft("2026-10-13") }));
    const all = store.listStatementLinks();
    expect(all).toHaveLength(2);
    expect(all.filter((l) => l.revokedAt === null)).toHaveLength(1);
    expect(all.find((l) => l.revokedAt !== null)?.revokedReason).toBeTruthy();
    expect(statusOf(id)).toBe("registered");
    // 仕訳ごとの結びつき（失効したものを含む。作成の順）
    for (const link of all) expect(store.listLinksOfJournal(link.journalId)).toEqual([link]);
    expect(store.listLinksOfJournal("00000000-0000-7000-8000-000000000000")).toEqual([]);
  });

  it("振替の対は 1 つの仕訳の別々の行に 2 件結びつく（INV-43）", () => {
    mapAccount("サンプル銀行");
    mapAccount("テストカードA", { kind: "card", usage: "mixed", accountId: payable() });
    importRows([
      row({ content: "カード引落", amount: -30_000, transferFlag: true }),
      row({
        accountName: "テストカードA",
        content: "お支払い",
        amount: 30_000,
        transferFlag: true,
        date: "2026-10-12",
      }),
    ]);
    unwrap(buildCandidates(deps()));
    const r = unwrap(approveCandidate(deps(), statementIdOf(store, "カード引落")));
    expect(count("journals")).toBe(1);
    expect(r.pairLink?.statementId).toBe(statementIdOf(store, "お支払い"));
    expect(new Set(store.listStatementLinks().map((l) => l.journalLineId)).size).toBe(2);
    expect(statusOf(statementIdOf(store, "お支払い"))).toBe("registered");
  });

  it("結びつけ先の行に別の明細が結びついていれば JOURNAL_LINE_ALREADY_LINKED（部分 UNIQUE も同じ行を拒否する）", () => {
    mapAccount("サンプル銀行");
    const j = addJournal(rentDraft("2026-10-12"));
    importRows([
      row({ content: "家賃", amount: -80_000, date: "2026-10-12" }),
      row({ content: "家賃の二重", amount: -80_000, date: "2026-10-11" }),
    ]);
    const credit = j.lines.find((l) => l.side === "credit");
    const ref = { journalId: j.id, lineId: credit?.id ?? "" };
    unwrap(approveCandidate(deps(), statementIdOf(store, "家賃"), { match: ref }));
    const before = snapshot();
    expect(
      codeOf(approveCandidate(deps(), statementIdOf(store, "家賃の二重"), { match: ref })),
    ).toBe("JOURNAL_LINE_ALREADY_LINKED");
    expect(snapshot()).toEqual(before);
    // DB の部分 UNIQUE（有効な結びつきだけ）が、ドメインの検査をすり抜けた書き込みも止める
    expect(() =>
      store.insertStatementLink({
        id: randomUUIDv7(),
        statementId: statementIdOf(store, "家賃の二重"),
        journalId: j.id,
        journalLineId: ref.lineId,
        kind: "matched",
        createdAt: clock.now(),
        revokedAt: null,
        revokedReason: null,
      }),
    ).toThrow(/UNIQUE/);
    // 外せば、別の明細を結べる
    unwrap(unlinkStatement(deps(), statementIdOf(store, "家賃"), { reason: "誤り" }));
    unwrap(approveCandidate(deps(), statementIdOf(store, "家賃の二重"), { match: ref }));
    expect(store.listStatementLinks().filter((l) => l.revokedAt === null)).toHaveLength(1);
  });
});

describe("明細と結びついた仕訳の訂正（INV-44）", () => {
  const correct = (journalId: string, draft: JournalDraft) => {
    const j = ledger.getJournal(journalId);
    return correctJournal({ ledger, masters, ids, clock }, journalId, {
      ...draft,
      reason: "科目の誤り",
      version: j?.version ?? 1,
    });
  };
  /** 結びつきが指す行（仕訳の今の行から引く） */
  const linkedLine = (statementId: string) => {
    const link = store.listStatementLinks().find((l) => l.statementId === statementId);
    return ledger
      .getJournal(link?.journalId ?? "")
      ?.lines.find((l) => l.id === link?.journalLineId);
  };
  const supplies = () => accountIdOf(masters, "消耗品費");

  it("承認で作った仕訳の科目を訂正でき、結びつきは明細の口座の行を指したまま registered", () => {
    mapAccount("サンプル銀行");
    importRows([row({ content: "家賃", amount: -80_000 })]);
    const id = statementIdOf(store, "家賃");
    const journal = unwrap(approveCandidate(deps(), id, { draft: rentDraft() })).journal;
    const fixed = unwrap(
      correct(journal?.id ?? "", {
        date: "2026-10-12",
        memo: "家賃",
        lines: [
          { side: "debit", accountId: supplies(), amount: 80_000 },
          { side: "credit", accountId: bank(), amount: 80_000 },
        ],
      }),
    );
    expect(fixed.lines.map((l) => l.accountId)).toEqual([supplies(), bank()]);
    expect(linkedLine(id)?.accountId).toBe(bank());
    expect(statusOf(id)).toBe("registered");
  });

  it("照合で結んだ仕訳の行の順を入れ替えても、結びつきは同じ口座の行に付いていく", () => {
    mapAccount("サンプル銀行");
    const j = addJournal(rentDraft("2026-10-12"));
    importRows([row({ content: "家賃", amount: -80_000, date: "2026-10-12" })]);
    const id = statementIdOf(store, "家賃");
    const credit = j.lines.find((l) => l.side === "credit");
    unwrap(approveCandidate(deps(), id, { match: { journalId: j.id, lineId: credit?.id ?? "" } }));
    unwrap(
      correct(j.id, {
        date: "2026-10-12",
        memo: "家賃",
        lines: [
          { side: "credit", accountId: bank(), amount: 80_000 },
          { side: "debit", accountId: supplies(), amount: 50_000 },
          { side: "debit", accountId: rent(), amount: 30_000 },
        ],
      }),
    );
    expect(linkedLine(id)).toMatchObject({ side: "credit", accountId: bank(), lineNo: 1 });
    expect(statusOf(id)).toBe("registered");
  });

  it("振替の対（2 行とも結びつく仕訳）も訂正でき、2 件の結びつきが別々の行に残る", () => {
    mapAccount("サンプル銀行");
    mapAccount("テストカードA", { kind: "card", usage: "mixed", accountId: payable() });
    importRows([
      row({ content: "カード引落", amount: -30_000, transferFlag: true }),
      row({
        accountName: "テストカードA",
        content: "お支払い",
        amount: 30_000,
        transferFlag: true,
        date: "2026-10-12",
      }),
    ]);
    unwrap(buildCandidates(deps()));
    const journal = unwrap(approveCandidate(deps(), statementIdOf(store, "カード引落"))).journal;
    const before = ledger.getJournal(journal?.id ?? "");
    unwrap(
      correct(journal?.id ?? "", {
        date: before?.date ?? "",
        memo: "カードの引落（訂正）",
        lines: (before?.lines ?? []).map(({ side, accountId, subAccountId, amount }) => ({
          side,
          accountId,
          ...(subAccountId === null ? {} : { subAccountId }),
          amount,
        })),
      }),
    );
    expect(linkedLine(statementIdOf(store, "カード引落"))?.accountId).toBe(bank());
    expect(linkedLine(statementIdOf(store, "お支払い"))?.accountId).toBe(payable());
  });

  it("有効な結びつきを先に割り当てる: 銀行の行を分け直しても、有効な明細は同じ金額の銀行の行に残り、失効済みは残りの行へ", () => {
    mapAccount("サンプル銀行");
    const j = addJournal({
      date: "2026-10-12",
      memo: "家賃",
      lines: [
        { side: "debit", accountId: rent(), amount: 20_000 },
        { side: "credit", accountId: bank(), amount: 10_000 },
        { side: "credit", accountId: bank(), amount: 10_000 },
      ],
    });
    importRows([
      row({ content: "家賃1", amount: -10_000, date: "2026-10-12" }),
      row({ content: "家賃2", amount: -10_000, date: "2026-10-12" }),
    ]);
    const [, first, second] = j.lines;
    const revokedId = statementIdOf(store, "家賃1");
    const activeId = statementIdOf(store, "家賃2");
    // 失効させる結びつきを 1 行目の銀行の行に、有効な結びつきを 2 行目の銀行の行に
    unwrap(
      approveCandidate(deps(), revokedId, { match: { journalId: j.id, lineId: first?.id ?? "" } }),
    );
    unwrap(unlinkStatement(deps(), revokedId, { reason: "誤って結びつけた" }));
    unwrap(
      approveCandidate(deps(), activeId, { match: { journalId: j.id, lineId: second?.id ?? "" } }),
    );
    expect(ledger.lineLinks(j.id)).toEqual(
      expect.arrayContaining([
        { lineId: first?.id, active: false },
        { lineId: second?.id, active: true },
      ]),
    );

    // 銀行の行を 1 行にすると、有効な結びつきの口座（普通預金）の合計が変わるので拒否
    expectRejected(
      j.id,
      [
        { side: "debit", accountId: rent(), amount: 10_000 },
        { side: "credit", accountId: bank(), amount: 10_000 },
      ],
      "明細と結びついた口座（勘定科目・補助科目）の合計額は訂正で変えられません。結びつきを外すか、仕訳を取り消して明細から登録し直してください",
    );
    // 合計を保って銀行の行を分け直す（失効済みの行が先にあっても、有効な行が 10,000 の行を取る）
    const fixed = unwrap(
      correct(j.id, {
        date: "2026-10-12",
        memo: "家賃",
        lines: [
          { side: "debit", accountId: rent(), amount: 20_000 },
          { side: "credit", accountId: bank(), amount: 5_000 },
          { side: "credit", accountId: bank(), amount: 10_000 },
          { side: "credit", accountId: bank(), amount: 5_000 },
        ],
      }),
    );
    expect(fixed.lines.map((l) => l.id).slice(1, 3)).toEqual([first?.id, second?.id]);
    expect(linkedLine(activeId)).toMatchObject({
      side: "credit",
      accountId: bank(),
      amount: 10_000,
    });
    expect(statusOf(activeId)).toBe("registered");
    expect(statusOf(revokedId)).toBe("unprocessed");
  });

  /** 訂正を拒否し、仕訳・version・結びつき・監査が変わらないことを確かめる */
  const expectRejected = (
    journalId: string,
    lines: JournalDraft["lines"],
    message = "明細と結びついた行の貸借・勘定科目・補助科目・金額は訂正で変えられません。結びつきを外すか、仕訳を取り消して明細から登録し直してください",
  ) => {
    const before = { db: snapshot(), journal: ledger.getJournal(journalId) };
    const result = correct(journalId, { date: "2026-10-12", memo: "家賃", lines });
    expect(!result.ok && result.error).toMatchObject({
      code: "VALIDATION",
      message,
      details: { field: "lines" },
    });
    expect({ db: snapshot(), journal: ledger.getJournal(journalId) }).toEqual(before);
  };

  it("出金 1,200 を銀行 700＋500 で承認し、結びついていない銀行の行と相手の行を 100 ずつ増やす訂正は拒否（口座の合計が変わる）", () => {
    mapAccount("サンプル銀行");
    importRows([row({ content: "備品", amount: -1_200 })]);
    const id = statementIdOf(store, "備品");
    const journal = unwrap(
      approveCandidate(deps(), id, {
        draft: {
          date: "2026-10-10",
          memo: "備品",
          lines: [
            { side: "debit", accountId: supplies(), amount: 1_200 },
            { side: "credit", accountId: bank(), amount: 700 },
            { side: "credit", accountId: bank(), amount: 500 },
          ],
        },
      }),
    ).journal;
    const linked = linkedLine(id);
    expect(linked?.accountId).toBe(bank());
    // 結びついた行はそのまま、もう一方の銀行の行と相手の行を 100 増やす
    const other = linked?.amount === 700 ? 500 : 700;
    expectRejected(
      journal?.id ?? "",
      [
        { side: "debit", accountId: supplies(), amount: 1_300 },
        { side: "credit", accountId: bank(), amount: linked?.amount ?? 0 },
        { side: "credit", accountId: bank(), amount: other + 100 },
      ],
      "明細と結びついた口座（勘定科目・補助科目）の合計額は訂正で変えられません。結びつきを外すか、仕訳を取り消して明細から登録し直してください",
    );
    expect(statusOf(id)).toBe("registered");
  });

  it("同額・同科目で税区分だけ・タグだけが違う行を並べ替えても、結びつきは同じ税区分・タグの行を指す", () => {
    mapAccount("サンプル銀行");
    const tagA = randomUUIDv7();
    const tagB = randomUUIDv7();
    masters.insertTag({ id: tagA, name: "定期" });
    masters.insertTag({ id: tagB, name: "源泉" });
    const j = addJournal({
      date: "2026-10-12",
      memo: "家賃",
      lines: [
        { side: "debit", accountId: rent(), amount: 3_000 },
        { side: "credit", accountId: bank(), amount: 1_000, tagIds: [tagA, tagB] },
        { side: "credit", accountId: bank(), amount: 1_000, taxCategory: "PURCHASE_10" },
        { side: "credit", accountId: bank(), amount: 1_000 },
      ],
    });
    importRows([
      row({ content: "家賃1", amount: -1_000, date: "2026-10-12" }),
      row({ content: "家賃2", amount: -1_000, date: "2026-10-12" }),
    ]);
    const [, tagged, taxed] = j.lines;
    const plainTax = j.lines[3]?.taxCategory;
    const taggedId = statementIdOf(store, "家賃1");
    const taxedId = statementIdOf(store, "家賃2");
    unwrap(
      approveCandidate(deps(), taggedId, { match: { journalId: j.id, lineId: tagged?.id ?? "" } }),
    );
    unwrap(
      approveCandidate(deps(), taxedId, { match: { journalId: j.id, lineId: taxed?.id ?? "" } }),
    );
    unwrap(
      correct(j.id, {
        date: "2026-10-12",
        memo: "家賃",
        lines: [
          { side: "debit", accountId: rent(), amount: 3_000 },
          { side: "credit", accountId: bank(), amount: 1_000 },
          { side: "credit", accountId: bank(), amount: 1_000, tagIds: [tagB, tagA] },
          { side: "credit", accountId: bank(), amount: 1_000, taxCategory: "PURCHASE_10" },
        ],
      }),
    );
    expect(plainTax).not.toBe("PURCHASE_10");
    expect(new Set(linkedLine(taggedId)?.tagIds)).toEqual(new Set([tagA, tagB]));
    expect(linkedLine(taxedId)).toMatchObject({ taxCategory: "PURCHASE_10", tagIds: [] });
  });

  it("結びついた行の金額を変える訂正は拒否され、DB は変わらない", () => {
    mapAccount("サンプル銀行");
    importRows([row({ content: "家賃", amount: -80_000 })]);
    const id = statementIdOf(store, "家賃");
    const journal = unwrap(approveCandidate(deps(), id, { draft: rentDraft() })).journal;
    expectRejected(journal?.id ?? "", [
      { side: "debit", accountId: rent(), amount: 70_000 },
      { side: "credit", accountId: bank(), amount: 70_000 },
    ]);
    expect(statusOf(id)).toBe("registered");
  });

  it("結びついた行の科目を変える訂正も拒否され、DB は変わらない", () => {
    mapAccount("サンプル銀行");
    importRows([row({ content: "家賃", amount: -80_000 })]);
    const id = statementIdOf(store, "家賃");
    const journal = unwrap(approveCandidate(deps(), id, { draft: rentDraft() })).journal;
    expectRejected(journal?.id ?? "", [
      { side: "debit", accountId: rent(), amount: 80_000 },
      { side: "credit", accountId: payable(), amount: 80_000 },
    ]);
    expect(linkedLine(id)?.accountId).toBe(bank());
  });
});

describe("INV-47（承認の側）: 障害の注入", () => {
  it("どの書き込みで失敗しても、仕訳・結びつき・監査が残らず、最後は成功する（新規の承認）", () => {
    mapAccount("サンプル銀行");
    importRows([row({ content: "家賃", amount: -80_000 })]);
    const id = statementIdOf(store, "家賃");
    const uow = new FaultInjectingUow();
    const succeededAt = sweepFailures(
      uow,
      () => approveCandidate(deps(uow), id, { draft: rentDraft() }),
      () => {
        expect(count("journals")).toBe(1);
        expect(store.listStatementLinks()).toHaveLength(1);
        expect(statusOf(id)).toBe("registered");
      },
    );
    expect(succeededAt).toBeGreaterThan(3); // 仕訳・結びつき・監査と複数回の書き込みがある
  });

  it("取消のあとの再承認で、失効の書き込みの後に失敗しても失効が巻き戻る", () => {
    mapAccount("サンプル銀行");
    importRows([row({ content: "家賃", amount: -80_000 })]);
    const id = statementIdOf(store, "家賃");
    const first = unwrap(approveCandidate(deps(), id, { draft: rentDraft() }));
    const j = ledger.getJournal(first.journal?.id ?? "");
    unwrap(
      voidJournal({ ledger, masters, ids, clock }, j?.id ?? "", {
        reason: "取消",
        version: j?.version ?? 1,
      }),
    );
    const uow = new FaultInjectingUow();
    sweepFailures(
      uow,
      () => approveCandidate(deps(uow), id, { draft: rentDraft("2026-10-13") }),
      () => {
        expect(store.listStatementLinks().filter((l) => l.revokedAt === null)).toHaveLength(1);
        expect(statusOf(id)).toBe("registered");
      },
    );
    // 失敗の途中で、古い結びつきが失効したまま残ることはなかった（sweep の各回で snapshot を比べた）
    expect(store.listStatementLinks()).toHaveLength(2);
  });

  it("振替の対の承認も、どの書き込みで失敗しても全部巻き戻る（対の結びつきだけが残らない）", () => {
    mapAccount("サンプル銀行");
    mapAccount("テストカードA", { kind: "card", usage: "mixed", accountId: payable() });
    importRows([
      row({ content: "カード引落", amount: -30_000, transferFlag: true }),
      row({
        accountName: "テストカードA",
        content: "お支払い",
        amount: 30_000,
        transferFlag: true,
      }),
    ]);
    unwrap(buildCandidates(deps()));
    const uow = new FaultInjectingUow();
    sweepFailures(
      uow,
      () => approveCandidate(deps(uow), statementIdOf(store, "カード引落")),
      () => {
        expect(store.listStatementLinks()).toHaveLength(2);
        expect(count("journals")).toBe(1);
      },
    );
  });

  it("まとめて承認は明細ごとに 1 つの UnitOfWork（途中の明細の失敗でほかの承認は残る）", () => {
    mapAccount("サンプル銀行");
    importRows([
      row({ content: "家賃A", amount: -80_000, date: "2026-10-10" }),
      row({ content: "家賃B", amount: -70_000, date: "2026-10-11" }),
    ]);
    unwrap(buildCandidates(deps()));
    // 候補を作る段（match）は使わず、AI の候補を直接書いて、しきい値以上にする
    for (const [content, amount] of [
      ["家賃A", 80_000],
      ["家賃B", 70_000],
    ] as const) {
      store.upsertStatementCandidate({
        statementId: statementIdOf(store, content),
        method: "rule",
        purpose: "business",
        confidence: 90,
        reason: "テスト",
        draftJson: JSON.stringify(rentDraft("2026-10-12", amount)),
        ruleId: null,
        model: null,
        createdAt: clock.now(),
      });
    }
    // B の案を、貸借が合わない形に壊す（承認で UNBALANCED になる）
    const broken = rentDraft("2026-10-12", 70_000);
    const lines = broken.lines.map((l) => (l.side === "debit" ? { ...l, amount: 60_000 } : l));
    store.upsertStatementCandidate({
      statementId: statementIdOf(store, "家賃B"),
      method: "rule",
      purpose: "business",
      confidence: 90,
      reason: "テスト",
      draftJson: JSON.stringify({ ...broken, lines }),
      ruleId: null,
      model: null,
      createdAt: clock.now(),
    });
    const r = unwrap(
      approveBulk(deps(), {
        items: [
          { statementId: statementIdOf(store, "家賃A") },
          { statementId: statementIdOf(store, "家賃B") },
        ],
      }),
    );
    expect(r.approved).toEqual([statementIdOf(store, "家賃A")]);
    expect(r.failed.map((f) => [f.statementId, f.code])).toEqual([
      [statementIdOf(store, "家賃B"), "UNBALANCED"],
    ]);
    expect(count("journals")).toBe(1);
    expect(statusOf(statementIdOf(store, "家賃B"))).toBe("unprocessed");
  });
});

describe("除外・変更の確認・結びつきの取消の永続化", () => {
  it("除外 → 除外の取消が往復し、監査に理由が残る。登録済みは除外できない", () => {
    mapAccount("サンプル銀行");
    importRows([row({ content: "A" }), row({ content: "家賃", amount: -80_000 })]);
    const a = statementIdOf(store, "A");
    const ex = unwrap(excludeStatement(deps(), a, { reason: "私用" }));
    expect(ex.status).toBe("excluded");
    expect(store.listStatements().find((s) => s.id === a)).toMatchObject({
      excludedAt: clock.now(),
      excludedReason: "私用",
    });
    expect(codeOf(approveCandidate(deps(), a, { draft: rentDraft() }))).toBe("STATEMENT_EXCLUDED");
    unwrap(unexcludeStatement(deps(), a, { reason: "誤り" }));
    expect(store.listStatements().find((s) => s.id === a)).toMatchObject({
      excludedAt: null,
      excludedReason: null,
    });
    const actions = db.$client
      .prepare("SELECT action, reason FROM statement_audit_log WHERE target_id = ? ORDER BY rowid")
      .all(a);
    expect(actions).toEqual([
      { action: "exclude", reason: "私用" },
      { action: "unexclude", reason: "誤り" },
    ]);
    const rentId = statementIdOf(store, "家賃");
    unwrap(approveCandidate(deps(), rentId, { draft: rentDraft() }));
    expect(codeOf(excludeStatement(deps(), rentId, {}))).toBe("STATEMENT_ALREADY_REGISTERED");
  });

  it("変更ありの確認は changed_ack_at を書き、取込の再書き込みで NULL に戻る", () => {
    mapAccount("サンプル銀行");
    importRows([row({ content: "変更前" })]);
    const id = statementIdOf(store, "変更前");
    store.markStatementChanged(id, JSON.stringify({ amount: -2000 }));
    const v = unwrap(acknowledgeChange(deps(), id));
    expect(v.changed).toBeNull();
    expect(store.listStatements()[0]?.changedAckAt).toBe(clock.now());
    store.markStatementChanged(id, JSON.stringify({ amount: -3000 }));
    expect(store.listStatements()[0]?.changedAckAt).toBeNull();
  });

  it("matched の結びつきを外すと revoked_* が書かれ、仕訳は残る。同じ結びつきの二重の失効は例外", () => {
    mapAccount("サンプル銀行");
    const j = addJournal(rentDraft("2026-10-12"));
    importRows([row({ content: "家賃", amount: -80_000, date: "2026-10-12" })]);
    const id = statementIdOf(store, "家賃");
    const credit = j.lines.find((l) => l.side === "credit");
    unwrap(approveCandidate(deps(), id, { match: { journalId: j.id, lineId: credit?.id ?? "" } }));
    const v = unwrap(unlinkStatement(deps(), id, { reason: "誤って結びつけた" }));
    expect(v.status).toBe("unprocessed");
    const link = store.listStatementLinks()[0];
    expect(link).toMatchObject({ revokedAt: clock.now(), revokedReason: "誤って結びつけた" });
    expect(ledger.getJournal(j.id)?.status).toBe("active");
    expect(() => store.revokeStatementLink(link?.id ?? "", clock.now(), "もう一度")).toThrow();
  });
});
