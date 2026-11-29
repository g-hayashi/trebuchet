# 書き出し（016）

年度の帳簿を、税理士に渡す・他のソフトへ移る・手元に保管するための CSV にして、1 つの ZIP で書き出す（改修要望の D1・C5・C2）。バックアップ（004 の `.tbk`）と違い、平文で、このアプリへの復元には使えない。DB は変えない。

| 層 | 場所 |
|---|---|
| CSV の組み立て（純粋関数） | `packages/domain/src/export/`（`journals.ts`・`fixed-assets.ts`・`withholding.ts`・`receipts.ts`・`freee.ts`）。文字の符号化は既存の `reports/csv.ts` の `encodeCsv` |
| ユースケース | `packages/domain/src/usecases/export.ts`（`buildExport(deps, { year })` → ファイル名と本文の一覧） |
| ZIP | `apps/server/src/lib/zip.ts`（`node:zlib` の `deflateRawSync`・`crc32`。依存は足さない） |
| ルート | `apps/server/src/routes/export.ts`（`GET /api/entities/:entityId/export/:year`。ZIP を `attachment` で返す） |
| 画面 | `apps/web/src/features/export/`（`api.ts`、`ExportPage.tsx`）、`apps/web/src/routes/e/$entityId/export.tsx`。事業体のナビ「決算・申告」に「Export」を足す（画面の名前は Export。注意書きの動詞は「書き出す」のまま） |
| 帳票の印刷 | 帳票 5 画面（`routes/e/$entityId/reports/`）に `@media print` の CSS を足し、ブラウザの「PDF に保存」で PDF にする |
| マニュアル | 記事 `export`（`features/manual/content.ts`）、撮影 `apps/web/e2e/manual.capture.ts` |

## ZIP の中身（年度ごと）

| ファイル | 中身 |
|---|---|
| `仕訳.csv` | 年度の全仕訳（取消も含む）を 1 行 1 明細で。仕訳 ID・仕訳番号・状態（有効・取消）・訂正元の仕訳 ID を付け、訂正・取消の関係を追えるようにする |
| `freee形式_仕訳帳.csv` | 有効な仕訳を freee の仕訳帳の列（`import/freee/columns.ts`）で。このアプリの freee 取込で読み戻せる |
| `固定資産台帳.csv` | 資産と年度の償却額（009） |
| `源泉徴収.csv` | 年間の源泉徴収の入金を 1 行 1 入金で（013） |
| `証憑.csv` | 証憑の一覧（ファイル名・日付・金額・取引先・紐づく仕訳 ID）。原本は入れない |
| `帳票/*.csv` | 仕訳帳・総勘定元帳・試算表・損益計算書・貸借対照表（既存の `toCsv`） |

## 固有の規則

- **CSV は既存の形式**（BOM 付き UTF-8、CRLF、数式注入の対策）。`encodeCsv` を使い、エスケープを書き直さない。freee 形式も UTF-8 だけ（Shift_JIS は依存が要るため作らない）。
- **freee 形式は自分の取込で読み戻せる**: 書き出した CSV を `readFreeeFile` → `groupFreeeJournals` に通すと、日付・貸借・科目名・金額・取引先名が元の仕訳と一致する（fast-check の性質テスト。INV-14 の逆向き）。税区分は `FREEE_TAX_PROPOSALS` を逆に引いた名前で、逆引きがない区分（非課税・不課税）は `TAX_CATEGORIES` の表示名にする（取込では未定になり、利用者が一度対応づければ戻る。取込の初期案は変えない）。借方と貸方の摘要が違う明細は片側だけの行に分ける（摘要を失わない）。数式注入の対策で先頭に `'` が付いた値は、読み戻すと `'` が付いたままになる。
- **証憑の原本は入れない**（外に出す平文を最小にする。税理士から一式を求められたら別の PR で足す）。
- **画面で取り違えを防ぐ**: 書き出しの画面に「平文で保存される」「復元には使えない。控えはバックアップで取る」を示し、バックアップの画面へリンクする。
- **ZIP のファイル名は UTF-8**（汎用フラグの bit 11 を立てる）。ZIP は 1 回の応答で作り、ディスクに残さない。
- 不変条件は足さない（読み出しだけで、帳簿を変えない）。
