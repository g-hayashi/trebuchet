import { describe, expect, it } from "vitest";
import { toFixedAssetsCsv } from "../../src/export/fixed-assets.ts";
import type { FixedAssetWithDepreciation } from "../../src/usecases/blue-return.ts";
import { NOW } from "../test-dates.ts";
import { simpleRows } from "./export-fixtures.ts";

const asset = (over: Partial<FixedAssetWithDepreciation> = {}): FixedAssetWithDepreciation => ({
  id: "fa1",
  name: "ノートパソコン",
  quantity: "1台",
  acquiredOn: "2026-06-15",
  acquisitionCost: 200_000,
  method: "small_asset_28_2",
  usefulLifeYears: null,
  inServiceOn: null,
  priorAccumulated: 0,
  priorThroughYear: null,
  businessRatio: 8750,
  assetAccountId: "a1",
  linkedJournalId: null,
  note: null,
  disposedOn: null,
  disposalKind: null,
  createdAt: NOW,
  updatedAt: NOW,
  depreciation: {
    method: "small_asset_28_2",
    cost: 200_000,
    base: 200_000,
    ratePermille: null,
    months: null,
    openingBookValue: 0,
    ordinary: 200_000,
    total: 200_000,
    businessRatio: 8750,
    deductible: 175_000,
    closingBookValue: 0,
    disposalKind: null,
    disposalAmount: 0,
    disposalDeductible: 0,
  },
  depreciationError: null,
  ...over,
});

const accountName = (id: string) => `科目[${id}]`;

describe("toFixedAssetsCsv（固定資産台帳.csv）", () => {
  it("資産の項目と年度の償却額を 1 資産 1 行で出す", () => {
    const rows = simpleRows(toFixedAssetsCsv([asset()], accountName, 2026));
    expect(rows[0]).toEqual([
      "名称",
      "数量",
      "取得日",
      "事業供用日",
      "取得価額",
      "償却方法",
      "耐用年数",
      "事業専用割合（%）",
      "資産の科目",
      "前年末までの償却累計額",
      "除却日",
      "除却の種類",
      "備考",
      "償却率（千分率）",
      "償却月数",
      "期首の未償却残高",
      "本年分の普通償却費",
      "本年分の償却費合計",
      "必要経費算入額",
      "期末の未償却残高",
      "除却額",
      "除却の必要経費算入額",
      "計算できない理由",
      "登録した償却累計額",
      "登録した累計の年分",
    ]);
    expect(rows[1]).toEqual([
      "ノートパソコン",
      "1台",
      "2026-06-15",
      "",
      "200000",
      "少額の特例",
      "",
      "87.5",
      "科目[a1]",
      "0",
      "",
      "",
      "",
      "",
      "",
      "0",
      "200000",
      "200000",
      "175000",
      "0",
      "0",
      "0",
      "",
      "0",
      "",
    ]);
  });

  it("前年末までの償却累計額は年度の償却の計算から出し、登録値（年分つき）は別の列に出す", () => {
    const sl = (
      openingBookValue: number,
      over: Partial<FixedAssetWithDepreciation> = {},
    ): FixedAssetWithDepreciation => {
      const base = asset();
      if (base.depreciation === null) throw new Error("fixture");
      return asset({
        method: "straight_line",
        usefulLifeYears: 4,
        ...over,
        depreciation: {
          ...base.depreciation,
          method: "straight_line",
          ratePermille: 250,
          months: 12,
          openingBookValue,
        },
      });
    };
    // 2026 年初に供用、登録累計 0 の資産を 2027 年度で出す: 2026 年に 50,000 を償却済み
    const rows = simpleRows(
      toFixedAssetsCsv(
        [
          sl(150_000),
          sl(120_000, { priorAccumulated: 30_000, priorThroughYear: 2025 }),
          asset({ depreciation: null, depreciationError: null, priorAccumulated: 7 }),
          asset({ acquiredOn: "2027-03-01" }),
          asset({ acquiredOn: "2025-03-01" }),
        ],
        accountName,
        2027,
      ),
    );
    expect(rows.slice(1).map((r) => [r[9], r[23], r[24]])).toEqual([
      ["50000", "0", ""],
      ["80000", "30000", "2025"],
      ["", "7", ""],
      ["0", "0", ""],
      ["200000", "0", ""],
    ]);
  });

  it("定額法の資産の償却率・月数・除却を出す", () => {
    const rows = simpleRows(
      toFixedAssetsCsv(
        [
          asset({
            method: "straight_line",
            businessRatio: 10000,
            usefulLifeYears: 4,
            inServiceOn: "2026-07-01",
            disposedOn: "2026-12-31",
            disposalKind: "scrap",
            depreciation: {
              method: "straight_line",
              cost: 200_000,
              base: 200_000,
              ratePermille: 250,
              months: 6,
              openingBookValue: 200_000,
              ordinary: 25_000,
              total: 25_000,
              businessRatio: 10000,
              deductible: 25_000,
              closingBookValue: 0,
              disposalKind: "scrap",
              disposalAmount: 175_000,
              disposalDeductible: 175_000,
            },
          }),
        ],
        accountName,
        2026,
      ),
    );
    expect(rows[1]?.slice(3, 8)).toEqual(["2026-07-01", "200000", "定額法", "4", "100"]);
    expect(rows[1]?.slice(10, 12)).toEqual(["2026-12-31", "除却"]);
    expect(rows[1]?.slice(13, 15)).toEqual(["250", "6"]);
    expect(rows[1]?.slice(20, 22)).toEqual(["175000", "175000"]);
  });

  it("償却を計算できない資産は、償却額を空にして理由を出す", () => {
    const rows = simpleRows(
      toFixedAssetsCsv(
        [
          asset({
            depreciation: null,
            depreciationError: { code: "USEFUL_LIFE_UNSUPPORTED", details: null },
          }),
        ],
        accountName,
        2026,
      ),
    );
    expect(rows[1]?.slice(13, 22)).toEqual(["", "", "", "", "", "", "", "", ""]);
    expect(rows[1]?.[22]).toBe("耐用年数が償却率の表にありません");
  });

  it("カンマ・改行・数式の先頭を含む名称は符号化される", () => {
    const text = toFixedAssetsCsv(
      [asset({ name: '=A1,"x"', note: "1行目\r\n2行目" })],
      accountName,
      2026,
    );
    expect(text).toContain(`"'=A1,""x"""`);
    expect(text).toContain('"1行目\r\n2行目"');
  });
});
