import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Route as BalanceSheetRoute } from "@/routes/e/$entityId/reports/balance-sheet";
import { Route as GeneralLedgerRoute } from "@/routes/e/$entityId/reports/general-ledger";
import { Route as JournalBookRoute } from "@/routes/e/$entityId/reports/journal-book";
import { Route as ProfitAndLossRoute } from "@/routes/e/$entityId/reports/profit-and-loss";
import { Route as TrialBalanceRoute } from "@/routes/e/$entityId/reports/trial-balance";
import { ENTITY, uuid } from "../fixtures";
import { mockApi, ok } from "../mock-api";
import { renderRoute } from "../render-route";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const SCREENS = [
  ["仕訳帳", JournalBookRoute, "journal-book"],
  ["総勘定元帳", GeneralLedgerRoute, "general-ledger"],
  ["残高試算表", TrialBalanceRoute, "trial-balance"],
  ["損益計算書", ProfitAndLossRoute, "profit-and-loss"],
  ["貸借対照表", BalanceSheetRoute, "balance-sheet"],
] as const;

describe("帳票の印刷（016・C2）", () => {
  it.each(SCREENS)(
    "%s の操作部に「印刷」ボタンがあり、押すと window.print() を呼ぶ",
    async (_title, route, kind) => {
      const print = vi.fn();
      vi.stubGlobal("print", print);
      mockApi({ [`GET ${ENTITY}/fiscal-periods`]: () => ok({ fiscalPeriods: [] }) });
      renderRoute(route as never, {
        path: `/e/$entityId/reports/${kind}`,
        url: `/e/e1/reports/${kind}?from=2026-01-01&to=2026-12-31&asOf=2026-12-31`,
      });
      const button = await screen.findByRole("button", { name: "印刷" });
      // 主な操作は CSV や表示の側にあり、印刷は目立たない種類にする
      expect(button).not.toHaveClass("bg-primary");
      await userEvent.click(button);
      expect(print).toHaveBeenCalledTimes(1);
    },
  );
});

// 印刷では操作部（期間・基準日・科目の選択）を隠すので、紙・PDF に残る見出しに対象を出す。
// 見出しは画面では隠す（print.css の .print-only）。jsdom には CSS がないので DOM にある文言を確かめる
describe("帳票の印刷の見出し（対象期間・基準日・総勘定元帳の科目）", () => {
  const RANGE = "2026/01/01〜2026/12/31";
  const SCOPED = [
    ["仕訳帳", JournalBookRoute, "journal-book", `仕訳帳 ${RANGE}`],
    ["残高試算表", TrialBalanceRoute, "trial-balance", `残高試算表 ${RANGE}`],
    ["損益計算書", ProfitAndLossRoute, "profit-and-loss", `損益計算書 ${RANGE}`],
    ["貸借対照表", BalanceSheetRoute, "balance-sheet", "貸借対照表 2026/12/31 現在"],
  ] as const;

  it.each(SCOPED)("%s: 表示中の期間（基準日）を見出しに出す", async (_title, route, kind, name) => {
    mockApi({ [`GET ${ENTITY}/fiscal-periods`]: () => ok({ fiscalPeriods: [] }) });
    renderRoute(route as never, {
      path: `/e/$entityId/reports/${kind}`,
      url: `/e/e1/reports/${kind}?from=2026-01-01&to=2026-12-31&asOf=2026-12-31`,
    });
    expect(await screen.findByRole("heading", { name })).toBeInTheDocument();
  });

  it("総勘定元帳: 科目・補助科目の名前と期間を見出しに出す（補助科目がなければ科目だけ）", async () => {
    const ledger = (subAccount: { id: string; name: string } | null) => ({
      kind: "general-ledger",
      from: "2026-01-01",
      to: "2026-12-31",
      account: {
        accountId: uuid(1020),
        code: "1020",
        name: "普通預金",
        category: "asset",
        normalSide: "debit",
      },
      subAccount,
      broughtForward: 0,
      entries: [],
      totals: { debit: 0, credit: 0 },
      closing: 0,
      warnings: [],
    });
    mockApi({
      [`GET ${ENTITY}/fiscal-periods`]: () => ok({ fiscalPeriods: [] }),
      [`GET ${ENTITY}/reports/general-ledger`]: (c) =>
        ok(ledger(c.query.subAccountId ? { id: uuid(5001), name: "サンプル銀行 普通" } : null)),
    });
    const base = "/e/e1/reports/general-ledger?from=2026-01-01&to=2026-12-31";
    const view = renderRoute(GeneralLedgerRoute, {
      path: "/e/$entityId/reports/general-ledger",
      url: `${base}&accountId=${uuid(1020)}&subAccountId=${uuid(5001)}`,
    });
    expect(
      await screen.findByRole("heading", {
        name: `総勘定元帳 普通預金（サンプル銀行 普通） ${RANGE}`,
      }),
    ).toBeInTheDocument();
    view.unmount();

    renderRoute(GeneralLedgerRoute, {
      path: "/e/$entityId/reports/general-ledger",
      url: `${base}&accountId=${uuid(1020)}`,
    });
    expect(
      await screen.findByRole("heading", { name: `総勘定元帳 普通預金 ${RANGE}` }),
    ).toBeInTheDocument();
  });

  it("見出しは画面では隠し、印刷のときだけ出す（元の見出しは印刷で隠す）", () => {
    const css = readFileSync(
      resolve(import.meta.dirname, "../../src/features/reports/print.css"),
      "utf8",
    );
    // @media print の外（画面）で隠し、@media print の中で出す
    const [screenPart, printPart] = css.split("@media print");
    expect(screenPart).toMatch(/\.print-only\s*{[^}]*display:\s*none/);
    expect(printPart).toMatch(/\.print-only\s*{[^}]*display:\s*block/);
  });
});

describe("帳票の印刷用の CSS（features/reports/print.css）", () => {
  const css = readFileSync(
    resolve(import.meta.dirname, "../../src/features/reports/print.css"),
    "utf8",
  );

  it("印刷だけに効き、帳票の画面（.report-print）に絞る", () => {
    expect(css).toMatch(/@media print/);
    expect(css).toMatch(/\.report-print/);
    // 請求書・決算書の印刷を壊さないよう、帳票の画面が開いているときだけ他を隠す
    expect(css).toMatch(/body:has\(\.report-print\)/);
  });

  it("表の見出し行を各ページで繰り返し、行の途中で改ページしない", () => {
    expect(css).toMatch(/thead\s*{[^}]*display:\s*table-header-group/);
    expect(css).toMatch(/tr\s*{[^}]*break-inside:\s*avoid/);
  });

  it("操作の部品（.no-print）とナビを隠す", () => {
    expect(css).toMatch(/\.no-print/);
    expect(css).toMatch(/display:\s*none/);
  });
});

describe("全体の印刷用の CSS（src/print.css）は請求書があるときだけ他を隠す", () => {
  const css = readFileSync(resolve(import.meta.dirname, "../../src/print.css"), "utf8");

  it("[data-print-root] がない画面（帳票・決算書）の印刷を空白にしない", () => {
    expect(css).toMatch(/body:has\(\[data-print-root\]\)\s+:not/);
  });
});
