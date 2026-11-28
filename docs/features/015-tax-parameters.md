# 税制の値の対応状況（015）

PR 単位で進める最初の機能（`specs/` はない）。収録している税制の値（`seed/tax-parameters.ts`）と、年分ごとの確認の状況を、利用者が画面で確かめられるようにする。README の免責「改正に追いついていないことがあります」に対して、どの年分をいつ確かめたかと出典を見せる。値の計算は変えない。

| 層 | 場所 |
|---|---|
| 確認の記録（正本。年分・確認日・何を確かめたか） | `packages/domain/src/seed/tax-parameter-reviews.ts`（`TAX_PARAMETER_REVIEWS`、`FIRST_FISCAL_YEAR`） |
| 対応状況の組み立て（純関数） | `packages/domain/src/blue-return/tax-parameters.ts`（`taxParameterCoverage(reviews, params, today)`） |
| API の形 | `packages/schema/src/tax-parameters.ts`（`TaxParametersView`） |
| ルート | `apps/server/src/routes/tax-parameters.ts`（`GET /api/settings/tax-parameters`。`routes({ clock })`、`app.ts` で `.route("/settings", …)`） |
| 画面 | `apps/web/src/features/tax-parameters/`（`api.ts`、`labels.ts`、`TaxParametersPage.tsx`）、`apps/web/src/routes/settings/tax-parameters.tsx`。設定のナビ（`routes/settings/route.tsx` の `SETTINGS_NAV`）に「税制の値」を足す |
| 決算書の年分の画面の案内 | `apps/web/src/routes/e/$entityId/blue-return/$year/index.tsx`（見出しの下に 1 行。同じ query を使う） |
| マニュアル | 記事 `tax-parameters`（`features/manual/content.ts`）、撮影 `apps/web/e2e/manual.capture.ts` の設定の一覧 |

## 固有の規則

- **対応済みは明示的な記録だけで決める**。`TAX_PARAMETER_REVIEWS` にある年分が「確認済み」、ない年分は「未確認」。`effectiveTo` が null の行から「対応済み」を推し量らない（期限なしの行は、改正が入るまで古い値を返し続けるため。A1 の 2027 年分がその例）。
- **一覧に出す年分**は `FIRST_FISCAL_YEAR`（2020。青色申告特別控除の最古の `effectiveFrom`）から、`max(確認済みの最大の年分, today の年 + 1)` まで。未確認の年分も隠さない。
- **値は seed から返す**（事業体の `tax_parameters` 表は読まない）。表と seed の一致は db のテストが毎回確かめている。API は事業体に依らず、認証は既定（全権セッションと解錠）。
- **表示名と単位は web が持つ**（`labels.ts`。`key` ごとの日本語と単位: 円・月・年・px・万分率・営業日）。API の `key` は文字列で、schema は domain の `TaxParameterKey` に依存しない。知らない `key` は `key` のまま出す。
- **値を見直したら記録を足す**: 年分ごとに `{ fiscalYear, reviewedOn, note }` を 1 行。税制の値を足す・直すとき（`docs/features/003` の「税制の値の足し方」）は、確かめた年分の記録も一緒に足す・更新する。確認日は実際に確かめた日。
- **決算書の年分の画面**には、その年分の状況を 1 行で出す（「この年分の税制の値は確認済み（YYYY-MM-DD）」か「未確認。設定の「税制の値」で出典を確かめてください」）。確認済みでも免責（税務の助言はしない）は変わらないので、「正しい」とは書かない。
- 不変条件は足さない（計算を変えない）。
