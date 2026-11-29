import { type GeneralLedger, ReceiptQuery } from "@trebuchet/schema";
import { toFixedAssetsCsv } from "../export/fixed-assets.ts";
import { toFreeeJournalCsv } from "../export/freee.ts";
import { toGeneralLedgerAllCsv } from "../export/general-ledger.ts";
import { type JournalNames, toJournalsCsv } from "../export/journals.ts";
import { toReceiptsCsv } from "../export/receipts.ts";
import { toWithholdingCsv } from "../export/withholding.ts";
import type { LedgerRepository, ReceiptUnitOfWork } from "../ports.ts";
import { toCsv } from "../reports/csv.ts";
import {
  type FiscalPeriod,
  type Journal,
  ok,
  type ReceiptSearchRow,
  type Result,
} from "../types.ts";
import { type BlueReturnDeps, listFixedAssets } from "./blue-return.ts";
import { type InvoicingDeps, withholdingSummary } from "./invoicing.ts";
import { requirePeriod } from "./masters.ts";
import {
  getBalanceSheet,
  getGeneralLedger,
  getJournalBook,
  getProfitAndLoss,
  getTrialBalance,
} from "./reports.ts";

// 016: 年度の書き出し。読み出しのユースケース・リポジトリのポートだけを呼ぶ（帳簿を変えない）。
// 年度ごとに別々の読み出しなので、読み出しの間に他の操作が入ると、ファイルの間で内容がずれうる（ローカルの 1 人用）

export type ExportDeps = {
  /** 帳簿・マスタ・帳票（ReportRepository）・決算の設定（固定資産）。帳票と同じ組み立て */
  blueReturn: BlueReturnDeps;
  ledger: Pick<LedgerRepository, "findJournals">;
  invoicing: Pick<InvoicingDeps, "uow">;
  receipts: { uow: ReceiptUnitOfWork };
};

export type ExportFile = { path: string; text: string };

/** 仕訳・証憑を読むときの 1 ページの件数 */
const PAGE_SIZE = 200;

function collectJournals(deps: ExportDeps, period: FiscalPeriod): Journal[] {
  const journals: Journal[] = [];
  let cursor: string | undefined;
  do {
    const page = deps.ledger.findJournals({
      dateFrom: period.startDate,
      dateTo: period.endDate,
      includeVoided: true,
      limit: PAGE_SIZE,
      cursor,
    });
    journals.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined);
  return journals;
}

/**
 * 年度の証憑。取引年月日が年度の中のものに加えて、取引年月日が未入力のもの（どの年度にも属さず、
 * 書き出さないと一覧から落ちる）。削除済みも含める（削除日時と理由を CSV に出す）。取引年月日の順
 */
function collectReceipts(deps: ExportDeps, period: FiscalPeriod): Result<ReceiptSearchRow[]> {
  return deps.receipts.uow.run((tx) => {
    const found = new Map<string, ReceiptSearchRow>();
    const scan = (input: { dateFrom?: string; dateTo?: string; missing?: boolean }) => {
      let cursor: string | undefined;
      do {
        const page = tx.receipts.search(
          ReceiptQuery.parse({ ...input, includeDeleted: true, limit: PAGE_SIZE, cursor }),
        );
        for (const row of page.rows) {
          if (input.missing !== true || row.receipt.transactionDate === null) {
            found.set(row.receipt.id, row);
          }
        }
        cursor = page.nextCursor ?? undefined;
      } while (cursor !== undefined);
    };
    scan({ dateFrom: period.startDate, dateTo: period.endDate });
    scan({ missing: true });
    const key = (r: ReceiptSearchRow) => r.receipt.transactionDate ?? "9999-12-31";
    return ok(
      [...found.values()].sort(
        (a, b) =>
          key(a).localeCompare(key(b)) ||
          a.receipt.receivedAt.localeCompare(b.receipt.receivedAt) ||
          a.receipt.id.localeCompare(b.receipt.id),
      ),
    );
  });
}

/** 名前の引き方（引けなければ ID のまま） */
function namesOf(deps: ExportDeps): JournalNames & { accountName(id: string): string } {
  const { masters } = deps.blueReturn;
  const accounts = new Map(masters.listAccounts().map((a) => [a.id, a.name]));
  const subAccounts = new Map(masters.listSubAccounts().map((s) => [s.id, s.name]));
  const partners = new Map(masters.listPartners().map((p) => [p.id, p.name]));
  const tags = new Map(masters.listTags().map((t) => [t.id, t.name]));
  const accountName = (id: string) => accounts.get(id) ?? id;
  return {
    account: accountName,
    accountName,
    subAccount: (id) => subAccounts.get(id) ?? id,
    partner: (id) => partners.get(id) ?? id,
    tag: (id) => tags.get(id),
  };
}

/**
 * 年度の書き出しのファイル（016）。ZIP に入れる名前と本文の一覧を返す。`year` は暦年（会計期間の年度）で、
 * 会計期間がなければ VALIDATION。個人の事業体でなければ固定資産台帳は作らない（決算書と同じく個人だけ）。
 * 帳票は 5 種（仕訳帳・総勘定元帳・試算表・損益計算書・貸借対照表）を年度の全期間で作る。
 * 総勘定元帳は期間に動きか期首の残高がある科目ごとに 1 つの CSV にまとめる
 */
export function buildExport(
  deps: ExportDeps,
  params: { year: number },
): Result<{ files: ExportFile[] }> {
  const { year } = params;
  const { masters } = deps.blueReturn;
  const periodResult = requirePeriod(masters, year);
  if (!periodResult.ok) return periodResult;
  const period = periodResult.value;
  const range = { from: period.startDate, to: period.endDate };
  const names = namesOf(deps);

  const journals = collectJournals(deps, period);
  const files: ExportFile[] = [
    { path: "仕訳.csv", text: toJournalsCsv(journals, names) },
    { path: "freee形式_仕訳帳.csv", text: toFreeeJournalCsv(journals, names) },
  ];

  const assets = listFixedAssets(deps.blueReturn, { fiscalYear: year });
  if (assets.ok) {
    files.push({
      path: "固定資産台帳.csv",
      text: toFixedAssetsCsv(assets.value, names.accountName),
    });
  } else if (assets.error.code !== "ENTITY_KIND_UNSUPPORTED") {
    return assets;
  }

  const withholding = withholdingSummary(deps.invoicing, year);
  if (!withholding.ok) return withholding;
  files.push({ path: "源泉徴収.csv", text: toWithholdingCsv(withholding.value) });

  const receipts = collectReceipts(deps, period);
  if (!receipts.ok) return receipts;
  files.push({ path: "証憑.csv", text: toReceiptsCsv(receipts.value) });

  const book = getJournalBook(deps.blueReturn, range);
  if (!book.ok) return book;
  const trial = getTrialBalance(deps.blueReturn, range);
  if (!trial.ok) return trial;
  const profitAndLoss = getProfitAndLoss(deps.blueReturn, range);
  if (!profitAndLoss.ok) return profitAndLoss;
  const balanceSheet = getBalanceSheet(deps.blueReturn, { asOf: period.endDate });
  if (!balanceSheet.ok) return balanceSheet;

  const ledgers: GeneralLedger[] = [];
  for (const row of trial.value.rows) {
    const ledger = getGeneralLedger(deps.blueReturn, { ...range, accountId: row.accountId });
    if (!ledger.ok) return ledger;
    ledgers.push(ledger.value);
  }

  files.push(
    { path: "帳票/仕訳帳.csv", text: toCsv(book.value) },
    { path: "帳票/総勘定元帳.csv", text: toGeneralLedgerAllCsv(ledgers) },
    { path: "帳票/試算表.csv", text: toCsv(trial.value) },
    { path: "帳票/損益計算書.csv", text: toCsv(profitAndLoss.value) },
    { path: "帳票/貸借対照表.csv", text: toCsv(balanceSheet.value) },
  );
  return ok({ files });
}
