# 税制の値と出典の一覧（015）

PR 単位で進める最初の機能（`specs/` はない）。収録している税制の値（`seed/tax-parameters.ts`）と出典を、利用者が画面で確かめられるようにする。README の免責「改正に追いついていないことがあります」に対して、収録している値・適用の期間・出典を見せる。値の計算は変えない。

| 層 | 場所 |
|---|---|
| API の形 | `packages/schema/src/tax-parameters.ts`（`TaxParametersView`） |
| ルート | `apps/server/src/routes/tax-parameters.ts`（`GET /api/settings/tax-parameters`。`app.ts` で `.route("/settings", …)`） |
| 画面 | `apps/web/src/features/tax-parameters/`（`api.ts`、`labels.ts`、`TaxParametersPage.tsx`）、`apps/web/src/routes/settings/tax-parameters.tsx`。設定のナビ（`routes/settings/route.tsx` の `SETTINGS_NAV`）に「税制の値」を足す |
| マニュアル | 記事 `tax-parameters`（`features/manual/content.ts`）、撮影 `apps/web/e2e/manual.capture.ts` の設定の一覧 |

## 固有の規則

- **値は seed から返す**（事業体の `tax_parameters` 表は読まない）。表と seed の一致は db のテストが毎回確かめている。API は事業体に依らず、認証は既定（全権セッションと解錠）。
- **表示名と単位は web が持つ**（`labels.ts`。`key` ごとの日本語と単位: 円・月・年・px・万分率・営業日）。API の `key` は文字列で、schema は domain の `TaxParameterKey` に依存しない。知らない `key` は `key` のまま出す。
- 年分ごとの確認の記録は持たない（確認の履歴は git のコミットで足りる。利用者の判断）。
- 不変条件は足さない（計算を変えない）。
