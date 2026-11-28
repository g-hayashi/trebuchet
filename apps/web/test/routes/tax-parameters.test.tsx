import { screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Route } from "@/routes/settings/tax-parameters";
import { apiError, mockApi, ok } from "../mock-api";
import { renderRoute } from "../render-route";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const view = {
  years: [
    { fiscalYear: 2026, status: "reviewed", reviewedOn: "2026-11-28", note: "合成の記録" },
    { fiscalYear: 2020, status: "unreviewed", reviewedOn: null, note: null },
  ],
  parameters: [
    {
      key: "SMALL_ASSET_THRESHOLD",
      effectiveFrom: "2022-04-01",
      effectiveTo: null,
      value: 300000,
      sourceUrl: "https://www.nta.go.jp/taxes/example/a.htm",
    },
    {
      key: "WITHHOLDING_RATE_LOW",
      effectiveFrom: "2013-01-01",
      effectiveTo: "2037-12-31",
      value: 1021,
      sourceUrl: "https://www.example.go.jp/b",
    },
    {
      key: "LUMP_SUM_YEARS",
      effectiveFrom: "2020-01-01",
      effectiveTo: null,
      value: 3,
      sourceUrl: "https://www.nta.go.jp/c",
    },
    {
      key: "UNKNOWN_KEY",
      effectiveFrom: "2020-01-01",
      effectiveTo: null,
      value: 7,
      sourceUrl: "https://nta.go.jp/d",
    },
  ],
};

const open = () =>
  renderRoute(Route, { path: "/settings/tax-parameters", url: "/settings/tax-parameters" });

const rowOf = (table: HTMLElement, text: string) => {
  const row = within(table)
    .getAllByRole("row")
    .find((r) => r.textContent?.includes(text));
  if (!row) throw new Error(`${text} の行がありません`);
  return row;
};

describe("税制の値の画面（015）", () => {
  it("見出しと説明、2 つの表を出す", async () => {
    mockApi({ "GET /api/settings/tax-parameters": () => ok(view) });
    open();

    expect(await screen.findByRole("heading", { name: "税制の値", level: 1 })).toBeInTheDocument();
    expect(
      screen.getByText(/税務の助言ではないので、申告の前に出典で確かめてください/),
    ).toBeInTheDocument();
    expect(await screen.findByRole("table", { name: "年分ごとの確認" })).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "収録している値" })).toBeInTheDocument();
  });

  it("年分ごとに確認済み（確認日・内容）と未確認を示す", async () => {
    mockApi({ "GET /api/settings/tax-parameters": () => ok(view) });
    open();

    const table = await screen.findByRole("table", { name: "年分ごとの確認" });
    const reviewed = rowOf(table, "2026");
    expect(within(reviewed).getByText("確認済み")).toBeInTheDocument();
    expect(within(reviewed).getByText("2026-11-28")).toBeInTheDocument();
    expect(within(reviewed).getByText("合成の記録")).toBeInTheDocument();
    const unreviewed = rowOf(table, "2020");
    expect(within(unreviewed).getByText("未確認")).toBeInTheDocument();
  });

  it("値は単位つきで出す（円は 3 桁区切り、万分率は %、年）", async () => {
    mockApi({ "GET /api/settings/tax-parameters": () => ok(view) });
    open();

    const table = await screen.findByRole("table", { name: "収録している値" });
    const yen = rowOf(table, "少額減価償却資産の特例の基準額（1 件あたり）");
    expect(within(yen).getByText("300,000円")).toBeInTheDocument();
    expect(within(yen).getByText("2022-04-01〜期限なし")).toBeInTheDocument();
    const rate = rowOf(table, "源泉徴収の税率（境目まで）");
    expect(within(rate).getByText("10.21%")).toBeInTheDocument();
    expect(within(rate).getByText("2013-01-01〜2037-12-31")).toBeInTheDocument();
    const years = rowOf(table, "一括償却の年数");
    expect(within(years).getByText("3年")).toBeInTheDocument();
  });

  it("知らない項目は key のまま、単位なしで出す", async () => {
    mockApi({ "GET /api/settings/tax-parameters": () => ok(view) });
    open();

    const table = await screen.findByRole("table", { name: "収録している値" });
    const row = rowOf(table, "UNKNOWN_KEY");
    expect(within(row).getByText("7")).toBeInTheDocument();
  });

  it("出典は URL のホスト名だけを表示し、新しいタブで開くリンクにする", async () => {
    mockApi({ "GET /api/settings/tax-parameters": () => ok(view) });
    open();

    const table = await screen.findByRole("table", { name: "収録している値" });
    const link = within(rowOf(table, "少額減価償却資産")).getByRole("link", {
      name: "www.nta.go.jp",
    });
    expect(link).toHaveAttribute("href", "https://www.nta.go.jp/taxes/example/a.htm");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noreferrer");
  });

  it("API が失敗したらエラーを出す", async () => {
    mockApi({
      "GET /api/settings/tax-parameters": () => apiError(400, "VALIDATION", "読み込めません"),
    });
    open();

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "年分ごとの確認" })).not.toBeInTheDocument();
  });
});
