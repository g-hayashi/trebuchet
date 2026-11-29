import { describe, expect, it } from "vitest";
import { toFreeeJournalCsv } from "../../src/export/freee.ts";
import { toCsv } from "../../src/reports/csv.ts";
import { TAX_PARAMETERS } from "../../src/seed/tax-parameters.ts";
import type { FixedAsset } from "../../src/types.ts";
import { createJournal } from "../../src/usecases/create-journal.ts";
import { buildExport, type ExportDeps } from "../../src/usecases/export.ts";
import { getJournalBook } from "../../src/usecases/reports.ts";
import { voidJournal } from "../../src/usecases/void-journal.ts";
import { setupHome } from "../home-setup.ts";
import { invoiceRecord } from "../invoicing-setup.ts";
import { fakeSha, seedReceipt } from "../receipt-setup.ts";
import { codeOf, errorOf, unwrap } from "../result.ts";
import { NOW } from "../test-dates.ts";
import { simpleRows } from "./export-fixtures.ts";

// 016: buildExport。読み出しのユースケースを束ね、ZIP に入れるファイルの名前と本文の一覧を返す

const PATHS = [
  "仕訳.csv",
  "freee形式_仕訳帳.csv",
  "固定資産台帳.csv",
  "源泉徴収.csv",
  "証憑.csv",
  "帳票/仕訳帳.csv",
  "帳票/総勘定元帳.csv",
  "帳票/試算表.csv",
  "帳票/損益計算書.csv",
  "帳票/貸借対照表.csv",
];

function setup() {
  const t = setupHome();
  t.closing.taxParameters = [...TAX_PARAMETERS];
  const deps: ExportDeps = {
    blueReturn: t.deps.blueReturn,
    ledger: t.ledger,
    invoicing: t.deps.invoicing,
    receipts: t.deps.receipts,
  };
  const journal = (date: string, amount: number, over: Record<string, unknown> = {}) => {
    const r = createJournal(t.ledgerDeps, {
      date,
      memo: "売上",
      lines: [
        { side: "debit", accountId: t.accountId("普通預金"), amount },
        { side: "credit", accountId: t.accountId("売上高"), amount },
      ],
      ...over,
    });
    return unwrap(r).journal;
  };
  const files = (year = 2026) => {
    const built = unwrap(buildExport(deps, { year })).files;
    return new Map(built.map((f) => [f.path, f.text]));
  };
  return { ...t, deps, journal, files };
}

describe("buildExport", () => {
  it("データがなくても全ファイルを返す（見出しだけ）。順は文書の「ZIP の中身」", () => {
    const t = setup();
    const built = unwrap(buildExport(t.deps, { year: 2026 })).files;
    expect(built.map((f) => f.path)).toEqual(PATHS);
    for (const f of built) expect(f.text.startsWith("﻿")).toBe(true);
    expect(simpleRows(t.files().get("仕訳.csv") ?? "")).toHaveLength(1);
  });

  it("会計期間がない年度は VALIDATION", () => {
    const t = setup();
    expect(codeOf(buildExport(t.deps, { year: 2031 }))).toBe("VALIDATION");
  });

  it("仕訳.csv は年度の仕訳を取消・訂正も含めて出し、freee 形式には有効な仕訳だけが出る", () => {
    const t = setup();
    const original = t.journal("2025-12-20", 5000);
    t.closeYear(2025);
    const kept = t.journal("2026-02-01", 1100);
    const voided = t.journal("2026-03-01", 2200);
    unwrap(voidJournal(t.ledgerDeps, voided.id, { reason: "二重登録", version: voided.version }));
    const correction = t.journal("2026-04-01", 300, { correctsJournalId: original.id });

    const files = t.files();
    const rows = simpleRows(files.get("仕訳.csv") ?? "").slice(1);
    const ids = new Set(rows.map((r) => r[0]));
    // 2025 年の仕訳は含まない。年度の 3 仕訳（有効・取消・訂正）は全部ある
    expect(ids).toEqual(new Set([kept.id, voided.id, correction.id]));
    const stateOf = (id: string) => rows.find((r) => r[0] === id)?.[3];
    expect(stateOf(kept.id)).toBe("有効");
    expect(stateOf(voided.id)).toBe("取消");
    expect(rows.find((r) => r[0] === correction.id)?.[4]).toBe(original.id);

    // freee 形式は伝票番号（3 列目）に仕訳番号を置く
    const freee = simpleRows(files.get("freee形式_仕訳帳.csv") ?? "").slice(1);
    expect(new Set(freee.map((r) => r[2]))).toEqual(
      new Set([String(kept.journalNo), String(correction.journalNo)]),
    );
  });

  it("仕訳.csv の名前は科目・取引先のマスタから引く。値は符号化される", () => {
    const t = setup();
    const partner = t.addPartner({ name: "=取引先,A" });
    t.journal("2026-02-01", 1100, {
      memo: "=1+1",
      lines: [
        {
          side: "debit",
          accountId: t.accountId("普通預金"),
          amount: 1100,
          partnerId: partner.id,
          description: "a,b",
        },
        { side: "credit", accountId: t.accountId("売上高"), amount: 1100 },
      ],
    });
    const text = t.files().get("仕訳.csv") ?? "";
    expect(text).toContain("普通預金");
    expect(text).toContain("売上高");
    expect(text).toContain(`"'=取引先,A"`);
    expect(text).toContain("'=1+1");
    expect(text).toContain(',"a,b",');
  });

  it("帳票の 5 種は既存の toCsv と同じ内容（仕訳帳は年度の全期間）", () => {
    const t = setup();
    t.journal("2026-02-01", 1100);
    t.journal("2026-05-01", 2200);
    const period = t.masters.getFiscalPeriodByYear(2026);
    if (period === undefined) throw new Error("period");
    const book = unwrap(
      getJournalBook(t.deps.blueReturn, { from: period.startDate, to: period.endDate }),
    );
    const files = t.files();
    expect(files.get("帳票/仕訳帳.csv")).toBe(toCsv(book));
    expect(files.get("帳票/試算表.csv")).toContain("普通預金");
    expect(files.get("帳票/損益計算書.csv")).toContain("売上高");
    expect(files.get("帳票/貸借対照表.csv")).toContain("資産合計");
    // 総勘定元帳は動きのある科目ごとに、前期繰越・明細・合計
    const ledgerText = files.get("帳票/総勘定元帳.csv") ?? "";
    expect(ledgerText).toContain("普通預金");
    expect(ledgerText).toContain("前期繰越");
  });

  it("freee 形式は toFreeeJournalCsv と同じ内容", () => {
    const t = setup();
    const j = t.journal("2026-02-01", 1100);
    const names = {
      account: (id: string) => t.masters.listAccounts().find((a) => a.id === id)?.name ?? id,
      subAccount: () => undefined,
      partner: () => undefined,
      tag: () => undefined,
    };
    expect(t.files().get("freee形式_仕訳帳.csv")).toBe(toFreeeJournalCsv([j], names));
  });

  it("仕訳が 1 ページ（200 件）を超えても全件を出す", () => {
    const t = setup();
    for (let i = 0; i < 520; i++) t.journal("2026-02-01", 100 + i);
    const rows = simpleRows(t.files().get("仕訳.csv") ?? "").slice(1);
    expect(new Set(rows.map((r) => r[0])).size).toBe(520);
    expect(rows).toHaveLength(1040);
  });

  it("固定資産台帳.csv: 資産と年度の償却額", () => {
    const t = setup();
    const asset: FixedAsset = {
      id: "fa1",
      name: "ノートパソコン",
      quantity: null,
      acquiredOn: "2026-06-15",
      acquisitionCost: 200_000,
      method: "small_asset_28_2",
      usefulLifeYears: null,
      inServiceOn: null,
      priorAccumulated: 0,
      priorThroughYear: null,
      businessRatio: 10000,
      assetAccountId: t.accountId("工具器具備品"),
      linkedJournalId: null,
      note: null,
      disposedOn: null,
      disposalKind: null,
      createdAt: NOW,
      updatedAt: NOW,
    };
    t.closing.upsertFixedAsset(asset);
    const rows = simpleRows(t.files().get("固定資産台帳.csv") ?? "");
    expect(rows).toHaveLength(2);
    expect(rows[1]?.[0]).toBe("ノートパソコン");
    expect(rows[1]?.[8]).toBe("工具器具備品");
    expect(rows[1]?.[17]).toBe("200000");
  });

  it("源泉徴収.csv: 年間の入金を 1 行 1 入金で出す。他の年の入金は含まない", () => {
    const t = setup();
    t.invoicing.state.invoices.push(invoiceRecord({ id: "i1", recipientName: "株式会社A" }));
    const payment = (id: string, receivedOn: string, withholdingAmount: number) => ({
      id,
      invoiceId: "i1",
      receivedOn,
      amount: 90_000,
      feeAmount: 0,
      withholdingAmount,
      depositAccountId: t.accountId("普通預金"),
      depositSubAccountId: null,
      journalId: `j-${id}`,
      createdAt: NOW,
      voidedAt: null,
      voidReason: null,
      voidJournalId: null,
    });
    t.invoicing.state.payments.push(
      payment("pay1", "2026-11-05", 10_210),
      payment("pay2", "2025-11-05", 99),
    );
    const rows = simpleRows(t.files().get("源泉徴収.csv") ?? "");
    expect(rows.slice(1)).toEqual([
      ["株式会社A", "20261031-001", "2026-11-05", "100210", "10210"],
      ["合計", "", "", "100210", "10210"],
    ]);
  });

  it("証憑.csv: 年度の取引年月日の証憑と、取引年月日が未入力の証憑を出す。他の年は含まない", () => {
    const t = setup();
    seedReceipt(t.receiptUow, {
      id: "r-in",
      transactionDate: "2026-05-01",
      currentSha256: fakeSha(1),
    });
    seedReceipt(t.receiptUow, { id: "r-none", transactionDate: null, currentSha256: fakeSha(2) });
    seedReceipt(t.receiptUow, {
      id: "r-out",
      transactionDate: "2025-05-01",
      currentSha256: fakeSha(3),
    });
    const rows = simpleRows(t.files().get("証憑.csv") ?? "").slice(1);
    expect(rows.map((r) => r[0])).toEqual(["r-in", "r-none"]);
  });

  it("仕訳.csv のタグの列に、タグの名前を出す（複数は読点で区切る）", () => {
    const t = setup();
    t.masters.insertTag({ id: "tag-1", name: "案件A" });
    t.masters.insertTag({ id: "tag-2", name: "出張" });
    t.journal("2026-02-01", 1100, {
      lines: [
        {
          side: "debit",
          accountId: t.accountId("普通預金"),
          amount: 1100,
          tagIds: ["tag-1", "tag-2"],
        },
        { side: "credit", accountId: t.accountId("売上高"), amount: 1100 },
      ],
    });
    const rows = simpleRows(t.files().get("仕訳.csv") ?? "").slice(1);
    expect(rows.map((r) => r[15])).toEqual(["案件A、出張", ""]);
  });

  it("個人の事業体でなければ固定資産台帳.csv を省き、ほかのファイルは出す", () => {
    const t = setup();
    const profile = t.masters.getProfile();
    if (profile === undefined) throw new Error("profile");
    t.masters.saveProfile({ ...profile, kind: "corporation" });
    const paths = unwrap(buildExport(t.deps, { year: 2026 })).files.map((f) => f.path);
    expect(paths).toEqual(PATHS.filter((p) => p !== "固定資産台帳.csv"));
  });

  it("読み出しだけで、帳簿を変えない", () => {
    const t = setup();
    t.journal("2026-02-01", 1100);
    const before = structuredClone(t.ledger.state);
    t.files();
    expect(t.ledger.state).toEqual(before);
    expect(errorOf(buildExport(t.deps, { year: 2031 })).code).toBe("VALIDATION");
  });
});
