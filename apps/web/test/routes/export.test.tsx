import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Route } from "@/routes/e/$entityId/export";
import { ENTITY, uuid } from "../fixtures";
import { mockApi, ok } from "../mock-api";
import { renderRoute } from "../render-route";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const period = (fiscalYear: number) => ({
  id: uuid(fiscalYear),
  fiscalYear,
  startDate: `${fiscalYear}-01-01`,
  endDate: `${fiscalYear}-12-31`,
  status: "open",
  closedAt: null,
});

/** 今日より前の年度だけ（最新の会計期間 2025 が既定になり、時計に依らない） */
function renderExport(periods: unknown[] = [period(2024), period(2025)]) {
  mockApi({ [`GET ${ENTITY}/fiscal-periods`]: () => ok({ fiscalPeriods: periods }) });
  return renderRoute(Route, { path: "/e/$entityId/export", url: "/e/e1/export" });
}

describe("書き出しの画面（016）", () => {
  it("年度の既定は最新の会計期間で、ZIP のリンクはその年度の書き出しの URL。年度を変えると href が変わる", async () => {
    renderExport();
    const link = await screen.findByRole("link", { name: "ZIP をダウンロード" });
    expect(link).toHaveAttribute("href", `${ENTITY}/export/2025`);
    expect(link).toHaveAttribute("download");

    await userEvent.selectOptions(screen.getByRole("combobox", { name: "年度" }), "2024");
    expect(screen.getByRole("link", { name: "ZIP をダウンロード" })).toHaveAttribute(
      "href",
      `${ENTITY}/export/2024`,
    );
  });

  it("ZIP に入るファイルの一覧を、ファイル名と説明で示す", async () => {
    renderExport();
    const table = await screen.findByRole("table", { name: "ZIP に入るファイル" });
    for (const name of [
      "仕訳.csv",
      "freee形式_仕訳帳.csv",
      "固定資産台帳.csv",
      "源泉徴収.csv",
      "証憑.csv",
      "帳票/*.csv",
    ]) {
      expect(within(table).getByRole("cell", { name })).toBeInTheDocument();
    }
  });

  it("平文・復元できない・証憑の原本を含まない注意書きと、バックアップと証憑の画面へのリンクを出す", async () => {
    renderExport();
    const notes = await screen.findByRole("note", { name: "Export の注意" });
    expect(notes).toHaveTextContent("書き出したファイルは暗号化されず、平文で保存されます");
    expect(notes).toHaveTextContent(
      "このファイルからは復元できません。控えはバックアップで取ってください",
    );
    expect(notes).toHaveTextContent(
      "証憑の原本は含まれません。原本は証憑の画面から 1 件ずつ保存できます",
    );
    expect(within(notes).getByRole("link", { name: "バックアップ" })).toHaveAttribute(
      "href",
      "/settings/backup",
    );
    expect(within(notes).getByRole("link", { name: "証憑の画面" })).toHaveAttribute(
      "href",
      "/e/e1/receipts",
    );
  });

  it("主なボタンは 1 つだけ（variant=default の ZIP のダウンロード）", async () => {
    renderExport();
    const link = await screen.findByRole("link", { name: "ZIP をダウンロード" });
    const primary = document.querySelectorAll("a.bg-primary, button.bg-primary");
    expect(primary).toHaveLength(1);
    expect(primary[0]).toBe(link);
  });

  it("会計期間がなければ押せない（リンクを出さず、無効のボタンと会計期間の案内）", async () => {
    renderExport([]);
    await screen.findByText(/会計期間がありません/);
    expect(screen.getByRole("button", { name: "ZIP をダウンロード" })).toBeDisabled();
    expect(screen.queryByRole("link", { name: "ZIP をダウンロード" })).not.toBeInTheDocument();
  });
});
