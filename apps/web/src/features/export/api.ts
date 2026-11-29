import { entityPath } from "@/lib/api";

// 書き出しの API（016）。ZIP を `attachment` で返すので、`download` のリンクで保存する

/** 年度の書き出し（ZIP）のダウンロードの URL */
export const exportUrl = (entityId: string, year: number): string =>
  `${entityPath(entityId)}/export/${year}`;

/** ZIP に入るファイルと説明（docs/features/016-export.md の「ZIP の中身」。server の `buildExport` の並び） */
export const EXPORT_FILES: readonly { name: string; description: string }[] = [
  {
    name: "仕訳.csv",
    description:
      "年度の全仕訳（取消も含む）。状態と訂正元の仕訳 ID を付け、訂正・取消の関係を追える",
  },
  {
    name: "freee形式_仕訳帳.csv",
    description: "有効な仕訳を freee の仕訳帳の列で。このアプリの freee 取込で読み戻せる",
  },
  { name: "固定資産台帳.csv", description: "資産と年度の償却額" },
  { name: "源泉徴収.csv", description: "年間の源泉徴収の入金（1 行 1 入金）" },
  { name: "証憑.csv", description: "証憑の一覧（原本は含まない）" },
  {
    name: "帳票/*.csv",
    description: "仕訳帳・総勘定元帳・試算表・損益計算書・貸借対照表",
  },
];
