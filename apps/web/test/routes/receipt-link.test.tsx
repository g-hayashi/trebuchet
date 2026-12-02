import { type AnyRoute, createRootRoute } from "@tanstack/react-router";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReceiptDetail, ReceiptSummary } from "@trebuchet/schema";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { journalKeys } from "@/features/journals/api";
import { receiptKeys } from "@/features/receipts/api";
import { reportKeys } from "@/features/reports/api";
import { Route as JournalDetailRoute } from "@/routes/e/$entityId/journals/$journalId";
import { Route as JournalsRoute } from "@/routes/e/$entityId/journals/index";
import { Route as NewJournalRoute } from "@/routes/e/$entityId/journals/new";
import { Route as ReceiptRoute } from "@/routes/e/$entityId/receipts/$receiptId";
import { pickAccount } from "../account-combobox";
import { account, ENTITY, uuid } from "../fixtures";
import { type ApiCall, apiError, mockApi, ok } from "../mock-api";
import { RECEIPT_ID, receiptDetail, receiptReading, receiptSummary } from "../receipts-fixtures";
import { renderRoute, renderTree } from "../render-route";

// T023: 仕訳との結びつき（link・unlink・証憑から仕訳を作る）と、仕訳の一覧・詳細の証憑（H: §3・§4・§8）

const RECEIPT = `${ENTITY}/receipts/${RECEIPT_ID}`;

const ref = (journalNo: number, date: string, status: "active" | "voided" = "active") => ({
  id: uuid(9000 + journalNo),
  journalNo,
  date,
  status,
});
const candidate = (journalNo: number, date: string, total: number, daysDiff: number) => ({
  journal: ref(journalNo, date),
  total,
  daysDiff,
  amountMatches: total === 1100,
});

const CANDIDATES = [candidate(3, "2026-10-20", 1100, 0), candidate(5, "2026-10-22", 2000, 2)];

const linkedTo = (journalNo: number): Partial<ReceiptDetail> => ({
  linkState: "linked",
  journal: ref(journalNo, "2026-10-20"),
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const posts = (calls: ApiCall[], suffix: string) =>
  calls.filter((c) => c.method === "POST" && c.path === `${RECEIPT}/${suffix}`);

// ---- 証憑の詳細: 結びつける・付け替える・解除する ----

function renderReceipt() {
  return renderRoute(ReceiptRoute, {
    path: "/e/$entityId/receipts/$receiptId",
    url: `/e/e1/receipts/${RECEIPT_ID}`,
  });
}

/** 結びつきの操作を受けて状態を変える応答 */
function linkApi(
  initial: Partial<ReceiptDetail>,
  {
    link,
    unlink,
    extra = {},
  }: {
    link?: (call: ApiCall) => ReturnType<typeof ok>;
    unlink?: (call: ApiCall) => ReturnType<typeof ok>;
    extra?: Parameters<typeof mockApi>[0];
  } = {},
) {
  let current = receiptDetail(initial);
  return mockApi({
    [`GET ${RECEIPT}`]: () => ok({ receipt: current }),
    [`GET ${RECEIPT}/journal-candidates`]: () => ok({ candidates: CANDIDATES }),
    // 候補は前後の仕訳から作る（既定は CANDIDATES と同じ 2 件）
    [`GET ${ENTITY}/journals`]: () => ok({ journals: WINDOW_JOURNALS, nextCursor: null }),
    [`POST ${RECEIPT}/link`]: (call) => {
      if (link) return link(call);
      const { journalId } = call.body as { journalId: string };
      const picked = CANDIDATES.find((c) => c.journal.id === journalId);
      current = { ...current, linkState: "linked", journal: picked?.journal ?? null };
      return ok({ receipt: current }, 201);
    },
    [`POST ${RECEIPT}/unlink`]: (call) => {
      if (unlink) return unlink(call);
      current = { ...current, linkState: "none", journal: null };
      return ok({ receipt: current });
    },
    ...extra,
  });
}

/** 結びつきの後に読み直されるクエリ（仕訳・帳票・証憑）。invalidateLedger と証憑の query key */
function expectLedgerInvalidated(invalidate: ReturnType<typeof vi.spyOn>) {
  for (const queryKey of [journalKeys.all("e1"), reportKeys.all("e1"), receiptKeys.all("e1")]) {
    expect(invalidate).toHaveBeenCalledWith(expect.objectContaining({ queryKey }));
  }
}

describe("証憑の仕訳との結びつき（結びつける）", () => {
  it("候補を、金額が合う順に示し、選ぶと link を送って詳細に仕訳を示す", async () => {
    const calls = linkApi({});
    const { queryClient } = renderReceipt();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const u = userEvent.setup();
    const section = await screen.findByRole("region", { name: "仕訳との結びつき" });
    expect(section.closest("details")).toBeNull();
    const information = screen
      .getByText("証憑の情報", { selector: "summary" })
      .closest("details") as HTMLDetailsElement;
    expect(information).not.toHaveAttribute("open");
    expect(
      section.compareDocumentPosition(information) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    await u.click(await screen.findByRole("button", { name: "仕訳に結びつける" }));
    const dialog = await screen.findByRole("dialog", { name: "仕訳に結びつける" });
    const items = await within(dialog).findAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("仕訳 No.3");
    expect(items[0]).toHaveTextContent("2026-10-20");
    expect(items[0]).toHaveTextContent("1,100");
    expect(items[0]).toHaveTextContent("金額が一致");
    expect(items[1]).toHaveTextContent("仕訳 No.5");
    expect(items[1]).not.toHaveTextContent("金額が一致");

    await u.click(within(dialog).getByRole("button", { name: "仕訳 No.3 に結びつける" }));

    await waitFor(() => expect(posts(calls, "link")).toHaveLength(1));
    expect(posts(calls, "link")[0]?.body).toEqual({ journalId: uuid(9003) });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expectLedgerInvalidated(invalidate);
    // 詳細が読み直されて、結びついた仕訳へのリンクが出る
    expect(await screen.findByRole("link", { name: "仕訳 No.3 を開く" })).toHaveAttribute(
      "href",
      `/e/e1/journals/${uuid(9003)}`,
    );
    expect(screen.queryByRole("button", { name: "仕訳に結びつける" })).not.toBeInTheDocument();
  });

  it("キーワードで仕訳を探して結びつけられる", async () => {
    const calls = linkApi(
      {},
      {
        extra: {
          [`GET ${ENTITY}/journals`]: () =>
            ok({
              journals: [
                {
                  ...ref(8, "2026-09-01"),
                  memo: null,
                  lines: [
                    { id: uuid(1), side: "debit", accountId: uuid(10), amount: 3300 },
                    { id: uuid(2), side: "credit", accountId: uuid(11), amount: 3300 },
                  ],
                  receiptCount: 0,
                },
              ],
              nextCursor: null,
            }),
        },
      },
    );
    renderReceipt();
    const u = userEvent.setup();

    await u.click(await screen.findByRole("button", { name: "仕訳に結びつける" }));
    const dialog = await screen.findByRole("dialog", { name: "仕訳に結びつける" });
    await u.type(within(dialog).getByLabelText("キーワード"), "文具");
    await u.click(within(dialog).getByRole("button", { name: "検索" }));

    await u.click(await within(dialog).findByRole("button", { name: "仕訳 No.8 に結びつける" }));
    await waitFor(() => expect(posts(calls, "link")).toHaveLength(1));
    expect(posts(calls, "link")[0]?.body).toEqual({ journalId: uuid(9008) });
    const search = calls.find(
      (c) => c.method === "GET" && c.path === `${ENTITY}/journals` && c.query.q !== undefined,
    );
    expect(search?.query).toEqual({ q: "文具" });
  });

  it("すでに別の仕訳に結びついていれば（409 RECEIPT_ALREADY_LINKED）エラーを示す", async () => {
    linkApi(
      {},
      {
        link: () => apiError(409, "RECEIPT_ALREADY_LINKED", "すでに仕訳に結びついています"),
      },
    );
    renderReceipt();
    const u = userEvent.setup();
    await u.click(await screen.findByRole("button", { name: "仕訳に結びつける" }));
    const dialog = await screen.findByRole("dialog", { name: "仕訳に結びつける" });
    await u.click(await within(dialog).findByRole("button", { name: "仕訳 No.3 に結びつける" }));
    // 文言は画面が決める（エラーコードごと）
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "すでに別の仕訳に結びついています",
    );
  });

  it("候補がなければ知らせる", async () => {
    linkApi(
      {},
      { extra: { [`GET ${ENTITY}/journals`]: () => ok({ journals: [], nextCursor: null }) } },
    );
    renderReceipt();
    await userEvent.click(await screen.findByRole("button", { name: "仕訳に結びつける" }));
    const dialog = await screen.findByRole("dialog", { name: "仕訳に結びつける" });
    expect(await within(dialog).findByText("候補の仕訳がありません。")).toBeInTheDocument();
  });

  it("削除済みの証憑には結びつきの操作を出さない", async () => {
    linkApi({ deleted: true, deletedAt: "2026-10-21T00:00:00.000Z", deletedReason: "誤り" });
    renderReceipt();
    await screen.findByText(/削除済みです/);
    expect(screen.queryByRole("button", { name: "仕訳に結びつける" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "この証憑から仕訳を作る" })).not.toBeInTheDocument();
  });
});

describe("証憑の仕訳との結びつき（付け替え・解除）", () => {
  it("付け替えは replace: true で送り、422 REASON_REQUIRED を受けてから理由を求める", async () => {
    let attempts = 0;
    const calls = linkApi(linkedTo(3), {
      link: (call) => {
        attempts += 1;
        const body = call.body as { reason?: string };
        if (body.reason === undefined) {
          return apiError(422, "REASON_REQUIRED", "付け替えには理由が必要です");
        }
        return ok({ receipt: receiptDetail(linkedTo(5)) }, 201);
      },
    });
    const { queryClient } = renderReceipt();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const u = userEvent.setup();

    await u.click(await screen.findByRole("button", { name: "付け替える" }));
    const dialog = await screen.findByRole("dialog", { name: "仕訳に結びつける" });
    expect(within(dialog).queryByLabelText("理由")).not.toBeInTheDocument();
    await u.click(await within(dialog).findByRole("button", { name: "仕訳 No.5 に結びつける" }));

    // 理由の要否は server の応答で決まる。最初は理由なしで送る
    expect(await within(dialog).findByText("付け替えには理由が必要です")).toBeInTheDocument();
    expect(posts(calls, "link")[0]?.body).toEqual({ journalId: uuid(9005), replace: true });
    expect(invalidate).not.toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: journalKeys.all("e1") }),
    );

    await u.type(within(dialog).getByLabelText("理由"), "別の仕訳の証憑だった");
    await u.click(within(dialog).getByRole("button", { name: "付け替えを確定" }));
    await waitFor(() => expect(attempts).toBe(2));
    expect(posts(calls, "link")[1]?.body).toEqual({
      journalId: uuid(9005),
      replace: true,
      reason: "別の仕訳の証憑だった",
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expectLedgerInvalidated(invalidate);
  });

  it("結びつきの解除は理由を入れて送り、状態を読み直す", async () => {
    const calls = linkApi(linkedTo(3));
    const { queryClient } = renderReceipt();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const u = userEvent.setup();

    await u.click(await screen.findByRole("button", { name: "結びつきを解除" }));
    const dialog = await screen.findByRole("dialog", { name: "結びつきの解除" });
    await u.type(within(dialog).getByLabelText("理由"), "誤って結びつけた");
    await u.click(within(dialog).getByRole("button", { name: "解除を確定" }));

    await waitFor(() => expect(posts(calls, "unlink")).toHaveLength(1));
    expect(posts(calls, "unlink")[0]?.body).toEqual({ reason: "誤って結びつけた" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expectLedgerInvalidated(invalidate);
    expect(await screen.findByRole("button", { name: "仕訳に結びつける" })).toBeInTheDocument();
  });

  it("結びついた仕訳が取り消されている証憑は、そのことを示し、付け替えなしで結び直せる", async () => {
    const calls = linkApi({
      linkState: "journal_voided",
      journal: ref(3, "2026-10-20", "voided"),
      warnings: [{ code: "JOURNAL_VOIDED" }],
    });
    renderReceipt();
    const u = userEvent.setup();
    const section = await screen.findByRole("region", { name: "仕訳との結びつき" });
    expect(within(section).getByText(/この仕訳は取り消されています/)).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "仕訳に結びつける" }));
    const dialog = await screen.findByRole("dialog", { name: "仕訳に結びつける" });
    await u.click(await within(dialog).findByRole("button", { name: "仕訳 No.5 に結びつける" }));
    await waitFor(() => expect(posts(calls, "link")).toHaveLength(1));
    expect(posts(calls, "link")[0]?.body).toEqual({ journalId: uuid(9005) });
  });
});

// ---- 候補の行（摘要・取引先・科目）、おすすめ、検索 ----

const asset = { category: "asset", normalSide: "debit", reportSection: "BS_ASSET" } as const;
const bank = account(1020, "普通預金", asset);
const supplies = account(6010, "消耗品費", {
  category: "expense",
  normalSide: "debit",
  reportSection: "PL_EXPENSE",
});
const partnerShop = {
  id: uuid(7001),
  name: "合成の店",
  honorific: "御中",
  memo: null,
  isActive: true,
};

const AI_ON = {
  localEnabled: true,
  localAvailable: true,
  externalEnabled: true,
  externalBaseUrl: null,
  externalModel: null,
  receiptImagesEnabled: true,
  apiKeySet: true,
};
const jline = (
  n: number,
  side: "debit" | "credit",
  accountId: string,
  amount: number,
  over: { partnerId?: string | null; description?: string | null } = {},
) => ({
  id: uuid(n),
  lineNo: n,
  side,
  accountId,
  subAccountId: null,
  amount,
  taxCategory: "OUT_OF_SCOPE",
  taxAmount: 0,
  partnerId: null,
  description: null,
  tagIds: [],
  ...over,
});
const windowJournal = (
  journalNo: number,
  date: string,
  memo: string | null,
  lines: ReturnType<typeof jline>[],
) => ({
  ...ref(journalNo, date),
  memo,
  version: 1,
  correctsJournalId: null,
  lines,
  receiptCount: 0,
});
const WINDOW_JOURNALS = [
  windowJournal(3, "2026-10-20", "文具の購入", [
    jline(1, "debit", supplies.id, 1100, { partnerId: partnerShop.id }),
    jline(2, "credit", bank.id, 1100),
  ]),
  windowJournal(5, "2026-10-22", null, [
    jline(3, "debit", bank.id, 2000, { description: "家賃の入金" }),
    jline(4, "credit", bank.id, 2000),
  ]),
];
const withReading = {
  readings: [
    receiptReading({
      candidates: {
        transactionDate: null,
        amount: null,
        partnerName: null,
        accountCode: "6010",
        taxCategory: null,
      },
    }),
  ],
};
const supportApi = (journals: unknown = { journals: WINDOW_JOURNALS, nextCursor: null }) => ({
  [`GET ${ENTITY}/journals`]: () => ok(journals),
  [`GET ${ENTITY}/accounts`]: () => ok({ accounts: [supplies, bank] }),
  [`GET ${ENTITY}/partners`]: () => ok({ partners: [partnerShop] }),
  "GET /api/settings/ai": () => ok(AI_ON),
});
async function openDialog() {
  const u = userEvent.setup();
  await u.click(await screen.findByRole("button", { name: "仕訳に結びつける" }));
  return { u, dialog: await screen.findByRole("dialog", { name: "仕訳に結びつける" }) };
}

describe("結びつけ先の候補の行と提案", () => {
  it("候補と同じ日付の範囲の仕訳を読み、摘要・取引先・科目と、一致の根拠を行に出す", async () => {
    const calls = linkApi(withReading, { extra: supportApi() });
    renderReceipt();
    const { dialog } = await openDialog();
    const items = await within(dialog).findAllByRole("listitem");
    await waitFor(() => expect(items[0]).toHaveTextContent("文具の購入"));
    expect(items[0]).toHaveTextContent("合成の店");
    expect(items[0]).toHaveTextContent("消耗品費");
    expect(items[0]).toHaveTextContent("普通預金");
    for (const label of ["おすすめ", "金額が一致", "取引先が一致", "科目が一致"])
      expect(items[0]).toHaveTextContent(label);
    expect(items[1]).toHaveTextContent("家賃の入金");
    expect(items[1]).not.toHaveTextContent("おすすめ");
    expect(items[1]).not.toHaveTextContent("取引先が一致");
    const window = calls.find(
      (c) => c.method === "GET" && c.path === `${ENTITY}/journals` && c.query.dateFrom,
    );
    // 取引年月日 2026-10-20 の前後 14 日
    expect(window?.query).toMatchObject({
      dateFrom: "2026-10-06",
      dateTo: "2026-11-03",
      limit: "200",
    });
  });

  it("根拠で並べ直し、おすすめを先頭に出す。確定は結びつけるを押したときだけ", async () => {
    const calls = linkApi(withReading, {
      extra: {
        ...supportApi(),
        [`GET ${RECEIPT}/journal-candidates`]: () =>
          ok({
            candidates: [candidate(5, "2026-10-22", 1100, 2), candidate(3, "2026-10-20", 1100, 0)],
          }),
      },
    });
    renderReceipt();
    const { u, dialog } = await openDialog();
    await waitFor(async () => {
      const items = await within(dialog).findAllByRole("listitem");
      expect(items[0]).toHaveTextContent("仕訳 No.3");
      expect(items[0]).toHaveTextContent("おすすめ");
    });
    expect(posts(calls, "link")).toHaveLength(0);
    await u.click(within(dialog).getByRole("button", { name: "仕訳 No.3 に結びつける" }));
    await waitFor(() => expect(posts(calls, "link")).toHaveLength(1));
  });

  it("上位 5 件だけを出し、ほかの候補を開ける（前後の仕訳が取れず、候補の API の結果を使うとき）", async () => {
    const many = [1, 2, 3, 4, 5, 6, 7].map((n) => candidate(n, "2026-10-20", 500 + n, n));
    linkApi(
      {},
      {
        extra: {
          [`GET ${ENTITY}/journals`]: () => ({ status: 500, body: { message: "失敗" } }),
          [`GET ${RECEIPT}/journal-candidates`]: () => ok({ candidates: many }),
        },
      },
    );
    renderReceipt();
    const { u, dialog } = await openDialog();
    expect(await within(dialog).findAllByRole("listitem")).toHaveLength(5);
    await u.click(within(dialog).getByRole("button", { name: "ほかの候補を表示（2 件）" }));
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(7);
    expect(
      within(dialog).queryByRole("button", { name: /ほかの候補を表示/ }),
    ).not.toBeInTheDocument();
  });

  it("仕訳の一覧が取れなくても、今までの表示で候補を出して結びつけられる", async () => {
    const calls = linkApi(
      {},
      { extra: { [`GET ${ENTITY}/journals`]: () => ({ status: 500, body: { message: "失敗" } }) } },
    );
    renderReceipt();
    const { u, dialog } = await openDialog();
    const items = await within(dialog).findAllByRole("listitem");
    expect(items[0]).toHaveTextContent("仕訳 No.3");
    expect(items[0]).toHaveTextContent("1,100");
    await u.click(within(dialog).getByRole("button", { name: "仕訳 No.3 に結びつける" }));
    await waitFor(() => expect(posts(calls, "link")).toHaveLength(1));
  });

  it("前後の仕訳が複数ページあっても nextCursor をたどって全部読み、2 ページ目の金額一致の仕訳を候補に出す", async () => {
    const [, second] = WINDOW_JOURNALS;
    const onPage2 = windowJournal(9, "2026-10-21", "2 ページ目", [
      jline(91, "debit", supplies.id, 1100),
      jline(92, "credit", bank.id, 1100),
    ]);
    const linkedOnPage2 = { ...plainJournal(8, "2026-10-21"), receiptCount: 1 };
    const calls = linkApi(
      {},
      {
        extra: {
          ...supportApi(),
          [`GET ${ENTITY}/journals`]: (call: ApiCall) =>
            call.query.cursor === "c1"
              ? ok({ journals: [onPage2, linkedOnPage2], nextCursor: null })
              : ok({ journals: [second], nextCursor: "c1" }),
        },
      },
    );
    renderReceipt();
    const { dialog } = await openDialog();
    await waitFor(() => {
      const items = within(dialog).getAllByRole("listitem");
      expect(items).toHaveLength(2);
      expect(items[0]).toHaveTextContent("仕訳 No.9");
      expect(items[0]).toHaveTextContent("金額が一致");
      expect(items[1]).toHaveTextContent("仕訳 No.5");
    });
    // 結びつき済みの判定も 2 ページ目まで効く
    expect(within(dialog).queryByText(/仕訳 No\.8/)).not.toBeInTheDocument();
    const windowCalls = calls.filter(
      (c) => c.method === "GET" && c.path === `${ENTITY}/journals` && c.query.dateFrom,
    );
    expect(windowCalls.map((c) => c.query.cursor)).toEqual([undefined, "c1"]);
  });

  it("証憑が結びついた仕訳を外してから上限の件数に絞る（結びつき済みが枠を埋めない）", async () => {
    const [first, second] = WINDOW_JOURNALS;
    // 金額が一致して上位に並ぶ結びつき済みの仕訳が 20 件と、結びついていない仕訳が 1 件
    const linkedMany = Array.from({ length: 20 }, (_, i) => ({
      ...first,
      id: uuid(7000 + i),
      journalNo: 100 + i,
      receiptCount: 1,
    }));
    linkApi({}, { extra: supportApi({ journals: [...linkedMany, second], nextCursor: null }) });
    renderReceipt();
    const { dialog } = await openDialog();
    await waitFor(() => {
      const items = within(dialog).getAllByRole("listitem");
      expect(items).toHaveLength(1);
      expect(items[0]).toHaveTextContent("仕訳 No.5");
    });
  });

  it("同額の仕訳が 21 件あり 21 件目だけ取引先・科目が一致するとき、おすすめとして先頭に出す（20 件に絞る前に評価する）", async () => {
    const [first] = WINDOW_JOURNALS;
    // 21 件目（仕訳番号が最大）だけ、取引先が一致する。ほかの 20 件は同額・同日で取引先なし
    const plain = Array.from({ length: 20 }, (_, i) =>
      windowJournal(100 + i, "2026-10-20", `同額${i}`, [
        jline(8000 + i * 2, "debit", supplies.id, 1100),
        jline(8001 + i * 2, "credit", bank.id, 1100),
      ]),
    );
    const matching = { ...first, ...ref(200, "2026-10-20"), memo: "取引先が一致" };
    linkApi(withReading, {
      extra: supportApi({ journals: [...plain, matching], nextCursor: null }),
    });
    renderReceipt();
    const { u, dialog } = await openDialog();
    await waitFor(() => {
      const items = within(dialog).getAllByRole("listitem");
      expect(items[0]).toHaveTextContent("取引先が一致");
      expect(items[0]).toHaveTextContent("おすすめ");
    });
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(5);
    // 開いた全体は 20 件に絞る
    for (let i = 0; i < 3; i++)
      await u.click(within(dialog).getByRole("button", { name: /ほかの候補を表示/ }));
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(20);
    expect(
      within(dialog).queryByRole("button", { name: /ほかの候補を表示/ }),
    ).not.toBeInTheDocument();
  });

  it("証憑がすでに結びついた仕訳は候補に出さない。全部そうなら検索で探せると示す", async () => {
    const [first, second] = WINDOW_JOURNALS;
    linkApi(
      {},
      {
        extra: supportApi({
          journals: [{ ...first, receiptCount: 1 }, second],
          nextCursor: null,
        }),
      },
    );
    const view = renderReceipt();
    const { dialog } = await openDialog();
    await waitFor(() => {
      const items = within(dialog).getAllByRole("listitem");
      expect(items).toHaveLength(1);
      expect(items[0]).toHaveTextContent("仕訳 No.5");
    });
    view.unmount();

    linkApi(
      {},
      {
        extra: supportApi({
          journals: WINDOW_JOURNALS.map((j) => ({ ...j, receiptCount: 2 })),
          nextCursor: null,
        }),
      },
    );
    renderReceipt();
    const next = await openDialog();
    expect(
      await within(next.dialog).findByText(
        "候補の仕訳がありません。証憑が結びついた仕訳は、キーワードで探せます。",
      ),
    ).toBeInTheDocument();
    expect(within(next.dialog).queryAllByRole("listitem")).toHaveLength(0);
  });

  it("検索結果では証憑が結びついた仕訳も出し、「証憑あり」と示す", async () => {
    linkApi(
      {},
      {
        extra: {
          ...supportApi(),
          [`GET ${ENTITY}/journals`]: (call) =>
            ok({
              journals:
                call.query.q === undefined
                  ? WINDOW_JOURNALS
                  : [
                      {
                        ...windowJournal(8, "2026-09-01", "ノート", [
                          jline(5, "debit", supplies.id, 3300),
                        ]),
                        receiptCount: 1,
                      },
                    ],
              nextCursor: null,
            }),
        },
      },
    );
    renderReceipt();
    const { u, dialog } = await openDialog();
    await u.type(within(dialog).getByLabelText("キーワード"), "ノート");
    await u.click(within(dialog).getByRole("button", { name: "検索" }));
    const results = await within(dialog).findByRole("region", { name: "検索結果" });
    const item = await within(results).findByRole("listitem");
    expect(item).toHaveTextContent("仕訳 No.8");
    expect(item).toHaveTextContent("証憑あり");
  });

  it("キーワード検索は候補の上にあり、検索すると結果が候補の代わりに出て、候補に戻せる", async () => {
    linkApi(
      {},
      {
        extra: {
          ...supportApi(),
          [`GET ${ENTITY}/journals`]: (call) =>
            ok({
              journals:
                call.query.q === undefined
                  ? WINDOW_JOURNALS
                  : [
                      windowJournal(8, "2026-09-01", "ノート", [
                        jline(5, "debit", supplies.id, 3300),
                      ]),
                    ],
              nextCursor: null,
            }),
        },
      },
    );
    renderReceipt();
    const { u, dialog } = await openDialog();
    const form = within(dialog).getByRole("search", { name: "仕訳を探す" });
    const candidates = await within(dialog).findByRole("region", { name: "候補の仕訳" });
    expect(
      form.compareDocumentPosition(candidates) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    await u.type(within(dialog).getByLabelText("キーワード"), "ノート");
    await u.click(within(dialog).getByRole("button", { name: "検索" }));
    const results = await within(dialog).findByRole("region", { name: "検索結果" });
    expect(within(results).getByRole("listitem")).toHaveTextContent("ノート");
    expect(within(results).getByRole("listitem")).toHaveTextContent("消耗品費");
    expect(within(dialog).queryByRole("region", { name: "候補の仕訳" })).not.toBeInTheDocument();

    await u.click(within(dialog).getByRole("button", { name: "候補に戻る" }));
    expect(await within(dialog).findByRole("region", { name: "候補の仕訳" })).toBeInTheDocument();
    expect(within(dialog).queryByRole("region", { name: "検索結果" })).not.toBeInTheDocument();
  });
});

// ---- 基準の値（保存済み → AI の読み取り → 受領日）と、画面に収まる高さ ----

const plainJournal = (journalNo: number, date: string, amount = 1100) =>
  windowJournal(journalNo, date, `メモ${journalNo}`, [
    jline(journalNo * 10, "debit", supplies.id, amount),
    jline(journalNo * 10 + 1, "credit", bank.id, amount),
  ]);
const readingOf = (over: Partial<ReceiptReadingCandidates>) => ({
  readings: [
    receiptReading({
      candidates: {
        transactionDate: null,
        amount: null,
        partnerName: null,
        accountCode: null,
        taxCategory: null,
        ...over,
      },
    }),
  ],
});
type ReceiptReadingCandidates = ReturnType<typeof receiptReading>["candidates"];

/** 範囲（dateFrom・dateTo）で絞った仕訳を返す。候補 API は受領日（11/21）が基準の結果を返す */
function rangedApi(journals: ReturnType<typeof plainJournal>[]) {
  return {
    ...supportApi(),
    [`GET ${ENTITY}/journals`]: (call: ApiCall) =>
      ok({
        journals: journals.filter(
          (j) =>
            j.date >= (call.query.dateFrom ?? "0000-01-01") &&
            j.date <= (call.query.dateTo ?? "9999-12-31"),
        ),
        nextCursor: null,
      }),
    [`GET ${RECEIPT}/journal-candidates`]: () =>
      ok({
        candidates: [candidate(12, "2026-11-30", 1100, 9), candidate(13, "2026-11-22", 1100, 1)],
      }),
  };
}
const UNSAVED = { transactionDate: null, amount: null, partnerName: null };

describe("結びつけ先の基準", () => {
  const journals = [
    plainJournal(10, "2026-11-05"),
    plainJournal(11, "2026-11-06"),
    plainJournal(12, "2026-11-30"),
    plainJournal(13, "2026-11-22"),
  ];

  it("入力欄に AI の候補が入っている（未保存）と、その日付の前後の仕訳を出す（受領日の前後は出さない）", async () => {
    const calls = linkApi(
      {
        ...UNSAVED,
        receivedAt: "2026-11-21T01:00:00.000Z",
        ...readingOf({ transactionDate: "2026-11-06", amount: 1100 }),
      },
      { extra: rangedApi(journals) },
    );
    renderReceipt();
    await waitFor(() => expect(screen.getByLabelText("取引年月日")).toHaveValue("2026-11-06"));
    const { dialog } = await openDialog();
    await waitFor(() => expect(within(dialog).getAllByRole("listitem")).toHaveLength(2));
    const items = within(dialog).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("仕訳 No.11");
    expect(items[0]).toHaveTextContent("金額が一致");
    expect(items[1]).toHaveTextContent("仕訳 No.10");
    expect(within(dialog).queryByText(/仕訳 No\.12/)).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/仕訳 No\.13/)).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/AI の読み取りの値/)).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/受領日の前後/)).not.toBeInTheDocument();
    const window = calls.find(
      (c) => c.method === "GET" && c.path === `${ENTITY}/journals` && c.query.dateFrom,
    );
    expect(window?.query).toMatchObject({ dateFrom: "2026-10-23", dateTo: "2026-11-20" });
  });

  it("入力欄の日付・金額を手で変えると（未保存）、その値の前後・金額で探す", async () => {
    const calls = linkApi(
      { ...UNSAVED, transactionDate: "2026-11-22", amount: 1100 },
      {
        extra: rangedApi([
          plainJournal(10, "2026-11-05", 2000),
          plainJournal(11, "2026-11-06", 1100),
          plainJournal(13, "2026-11-22", 1100),
        ]),
      },
    );
    renderReceipt();
    const u = userEvent.setup();
    const date = await screen.findByLabelText("取引年月日");
    await waitFor(() => expect(date).toHaveValue("2026-11-22"));
    fireEvent.change(date, { target: { value: "2026-11-06" } });
    await u.clear(screen.getByLabelText("金額"));
    await u.type(screen.getByLabelText("金額"), "2,000");
    const { dialog } = await openDialog();
    await waitFor(() => expect(within(dialog).getAllByRole("listitem")).toHaveLength(2));
    const items = within(dialog).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("仕訳 No.10");
    expect(items[0]).toHaveTextContent("金額が一致");
    expect(items[1]).toHaveTextContent("仕訳 No.11");
    expect(within(dialog).queryByText(/仕訳 No\.13/)).not.toBeInTheDocument();
    const window = calls.filter(
      (c) => c.method === "GET" && c.path === `${ENTITY}/journals` && c.query.dateFrom,
    );
    expect(window.at(-1)?.query).toMatchObject({ dateFrom: "2026-10-23", dateTo: "2026-11-20" });
  });

  it("入力欄をいじらなければ、保存済みの値の前後で探す", async () => {
    const calls = linkApi(
      { ...UNSAVED, transactionDate: "2026-11-22", amount: 1100 },
      { extra: rangedApi(journals) },
    );
    renderReceipt();
    const { dialog } = await openDialog();
    await waitFor(() => expect(within(dialog).getAllByRole("listitem")).toHaveLength(2));
    const items = within(dialog).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("仕訳 No.13");
    expect(items[1]).toHaveTextContent("仕訳 No.12");
    expect(within(dialog).queryByText(/受領日の前後/)).not.toBeInTheDocument();
    const window = calls.find(
      (c) => c.method === "GET" && c.path === `${ENTITY}/journals` && c.query.dateFrom,
    );
    expect(window?.query).toMatchObject({ dateFrom: "2026-11-08", dateTo: "2026-12-06" });
  });

  it("取引年月日が空なら受領日の前後で探し、そのことを示す", async () => {
    linkApi({ ...UNSAVED, receivedAt: "2026-11-21T01:00:00.000Z" }, { extra: rangedApi(journals) });
    renderReceipt();
    const { dialog } = await openDialog();
    await waitFor(() => expect(within(dialog).getAllByRole("listitem")).toHaveLength(2));
    expect(within(dialog).getAllByRole("listitem")[0]).toHaveTextContent("仕訳 No.13");
    expect(
      within(dialog).getByText("取引年月日がないため受領日の前後で探しています"),
    ).toBeInTheDocument();
  });

  it("入力欄に 5 桁の年が入っても画面は落ちず、受領日の前後で探す", async () => {
    linkApi(
      { ...UNSAVED, transactionDate: "2026-11-06", receivedAt: "2026-11-21T01:00:00.000Z" },
      { extra: rangedApi(journals) },
    );
    renderReceipt();
    const date = await screen.findByLabelText("取引年月日");
    await waitFor(() => expect(date).toHaveValue("2026-11-06"));
    fireEvent.change(date, { target: { value: "20261-11-06" } });
    const { dialog } = await openDialog();
    await waitFor(() =>
      expect(within(dialog).getAllByRole("listitem")[0]).toHaveTextContent("仕訳 No.13"),
    );
    expect(
      within(dialog).getByText("取引年月日がないため受領日の前後で探しています"),
    ).toBeInTheDocument();
    expect(screen.getByRole("form", { name: "証憑の値" })).toBeInTheDocument();
  });

  it("保存済みの日付を入力欄で空にすると、受領日の前後で探す", async () => {
    linkApi(
      { ...UNSAVED, transactionDate: "2026-11-06", receivedAt: "2026-11-21T01:00:00.000Z" },
      { extra: rangedApi(journals) },
    );
    renderReceipt();
    const date = await screen.findByLabelText("取引年月日");
    await waitFor(() => expect(date).toHaveValue("2026-11-06"));
    fireEvent.change(date, { target: { value: "" } });
    const { dialog } = await openDialog();
    await waitFor(() =>
      expect(within(dialog).getAllByRole("listitem")[0]).toHaveTextContent("仕訳 No.13"),
    );
    expect(
      within(dialog).getByText("取引年月日がないため受領日の前後で探しています"),
    ).toBeInTheDocument();
  });
});

describe("ほかの候補の表示と、ダイアログの高さ", () => {
  it("ほかの候補は 5 件ずつ開き、残りの件数を示す", async () => {
    const many = Array.from({ length: 12 }, (_, i) => plainJournal(i + 1, "2026-10-20", 500 + i));
    linkApi({}, { extra: rangedApi(many) });
    renderReceipt();
    const { u, dialog } = await openDialog();
    await waitFor(() => expect(within(dialog).getAllByRole("listitem")).toHaveLength(5));
    await u.click(within(dialog).getByRole("button", { name: "ほかの候補を表示（7 件）" }));
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(10);
    await u.click(within(dialog).getByRole("button", { name: "ほかの候補を表示（2 件）" }));
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(12);
    expect(
      within(dialog).queryByRole("button", { name: /ほかの候補を表示/ }),
    ).not.toBeInTheDocument();
  });

  it("ダイアログは画面の高さに収め、はみ出す分をスクロールにする", async () => {
    linkApi({});
    renderReceipt();
    const { dialog } = await openDialog();
    expect(dialog).toHaveClass("max-h-[90dvh]", "overflow-y-auto");
  });
});

// ---- 証憑から仕訳を作る ----

type JournalBody = {
  date: string;
  memo?: string;
  lines: { side: string; accountId: string; amount: number; partnerId?: string }[];
};

function mockNewJournalApi(
  post: (call: ApiCall) => ReturnType<typeof ok>,
  detail = receiptDetail(),
  extra: Parameters<typeof mockApi>[0] = {},
) {
  return mockApi({
    [`GET ${RECEIPT}`]: () => ok({ receipt: detail }),
    [`GET ${ENTITY}/accounts`]: () => ok({ accounts: [supplies, bank] }),
    [`GET ${ENTITY}/partners`]: () => ok({ partners: [partnerShop] }),
    [`GET ${ENTITY}/tags`]: () => ok({ tags: [] }),
    [`GET ${ENTITY}/tax-settings`]: () =>
      ok({
        taxSettings: [
          {
            id: "t1",
            effectiveFrom: "2026-01-01",
            taxpayerStatus: "exempt",
            accountingMethod: "tax_included",
          },
        ],
      }),
    [`GET ${ENTITY}/tax-categories`]: () =>
      ok({ taxCategories: [{ code: "OUT_OF_SCOPE", name: "対象外", kind: null }], taxRates: [] }),
    [`GET ${ENTITY}/accounts/${supplies.id}/sub-accounts`]: () => ok({ subAccounts: [] }),
    [`GET ${ENTITY}/accounts/${bank.id}/sub-accounts`]: () => ok({ subAccounts: [] }),
    [`POST ${RECEIPT}/journal`]: post,
    ...extra,
  });
}

const renderNewFromReceipt = () =>
  renderRoute(NewJournalRoute, {
    path: "/e/$entityId/journals/new",
    url: `/e/e1/journals/new?receiptId=${RECEIPT_ID}`,
  });

describe("証憑から仕訳を作る", () => {
  it("詳細に入口を示す。値のフォームを送る submit のボタンで、画面の主のボタンにはしない", async () => {
    linkApi({});
    renderReceipt();
    const entry = await screen.findByRole("button", { name: "この証憑から仕訳を作る" });
    expect(entry).toHaveAttribute("type", "submit");
    expect(entry).toHaveAttribute("value", "journal");
    expect(entry.getAttribute("form")).toBe(
      screen.getByRole("form", { name: "証憑の値" }).getAttribute("id"),
    );
    expect(screen.queryByRole("link", { name: "この証憑から仕訳を作る" })).not.toBeInTheDocument();
  });

  describe("未保存の値を保存してから仕訳の入力へ移る", () => {
    const EMPTY_VALUES = { amount: null, transactionDate: null, partnerName: null };

    /** 証憑の詳細と仕訳の入力の両方の画面を持つ木。証憑の値の保存（PATCH）を受けて詳細を更新する */
    function renderDetailToJournal(
      patch: (call: ApiCall, current: ReceiptDetail) => ReturnType<typeof ok>,
      initial: Partial<ReceiptDetail> = EMPTY_VALUES,
    ) {
      let current = receiptDetail(initial);
      const calls = mockNewJournalApi(() => ok({}), current, {
        [`GET ${RECEIPT}`]: () => ok({ receipt: current }),
        [`PATCH ${RECEIPT}`]: (call) => {
          const reply = patch(call, current);
          if (reply.status === 200) {
            current = (reply.body as { receipt: ReceiptDetail }).receipt;
          }
          return reply;
        },
      });
      const rootRoute = createRootRoute();
      rootRoute.addChildren([
        ReceiptRoute.update({
          id: "/e/$entityId/receipts/$receiptId",
          path: "/e/$entityId/receipts/$receiptId",
          getParentRoute: () => rootRoute,
        } as Parameters<AnyRoute["update"]>[0]),
        NewJournalRoute.update({
          id: "/e/$entityId/journals/new",
          path: "/e/$entityId/journals/new",
          getParentRoute: () => rootRoute,
        } as Parameters<AnyRoute["update"]>[0]),
      ]);
      return { calls, ...renderTree(rootRoute, `/e/e1/receipts/${RECEIPT_ID}`) };
    }
    const patches = (calls: ApiCall[]) => calls.filter((c) => c.method === "PATCH");
    const applyPatch = (call: ApiCall, current: ReceiptDetail) =>
      ok({
        receipt: { ...current, ...(call.body as object), version: current.version + 1 },
      });

    it("未保存の金額を保存（PATCH）してから移り、仕訳の入力の初期値に金額が入る", async () => {
      const { calls, router } = renderDetailToJournal(applyPatch);
      const form = await screen.findByRole("form", { name: "証憑の値" });
      const u = userEvent.setup();
      await u.type(within(form).getByLabelText("金額"), "1100");
      await u.click(screen.getByRole("button", { name: "この証憑から仕訳を作る" }));

      expect(await screen.findByLabelText("1行目の金額")).toHaveValue("1100");
      expect(patches(calls).map((c) => c.body)).toEqual([{ version: 1, amount: 1100 }]);
      expect(router.state.location.pathname).toBe("/e/e1/journals/new");
      expect(router.state.location.search).toEqual({ receiptId: RECEIPT_ID });
    });

    it("金額の欄で Enter を押すと、保存だけして移らない（Enter の既定のボタンは保存だけのもの）", async () => {
      const { calls, router } = renderDetailToJournal(applyPatch);
      const form = await screen.findByRole("form", { name: "証憑の値" });
      const defaultButton = Array.from(
        document.querySelectorAll<HTMLButtonElement>('button[type="submit"]'),
      ).find((button) => button.form === form);
      expect(defaultButton).toBeDefined();
      expect(defaultButton?.hasAttribute("value")).toBe(false);
      const u = userEvent.setup();
      await u.type(within(form).getByLabelText("金額"), "1100{enter}");

      await waitFor(() =>
        expect(patches(calls).map((c) => c.body)).toEqual([{ version: 1, amount: 1100 }]),
      );
      expect(await screen.findByText("保存しました。")).toBeInTheDocument();
      expect(router.state.location.pathname).toBe(`/e/e1/receipts/${RECEIPT_ID}`);
    });

    it("変更がなければ PATCH を送らずに移る", async () => {
      const { calls, router } = renderDetailToJournal(applyPatch, {});
      await screen.findByRole("form", { name: "証憑の値" });
      await userEvent.click(await screen.findByRole("button", { name: "この証憑から仕訳を作る" }));

      expect(await screen.findByLabelText("1行目の金額")).toHaveValue("1100");
      expect(patches(calls)).toHaveLength(0);
      expect(router.state.location.pathname).toBe("/e/e1/journals/new");
    });

    it("保存が失敗したら移らず、エラーを示して入力を残す", async () => {
      const { calls, router } = renderDetailToJournal(() =>
        apiError(500, "RECEIPT_FILE_UNREADABLE", "保存できませんでした"),
      );
      const form = await screen.findByRole("form", { name: "証憑の値" });
      const u = userEvent.setup();
      await u.type(within(form).getByLabelText("金額"), "1100");
      await u.click(screen.getByRole("button", { name: "この証憑から仕訳を作る" }));

      expect(await screen.findByRole("alert")).toHaveTextContent("証憑のファイルを読み出せません");
      expect(patches(calls)).toHaveLength(1);
      expect(router.state.location.pathname).toBe(`/e/e1/receipts/${RECEIPT_ID}`);
      expect(within(form).getByLabelText("金額")).toHaveValue("1100");
    });

    it("入力済みの値を変えて 422 REASON_REQUIRED なら理由を求め、確定して保存できたら移る", async () => {
      const { calls, router } = renderDetailToJournal((call, current) => {
        const { reason } = call.body as { reason?: string };
        return reason === undefined
          ? apiError(422, "REASON_REQUIRED", "入力済みの値を変えるときは理由が必要です")
          : applyPatch(call, current);
      }, {});
      const form = await screen.findByRole("form", { name: "証憑の値" });
      const u = userEvent.setup();
      await u.clear(within(form).getByLabelText("金額"));
      await u.type(within(form).getByLabelText("金額"), "2000");
      await u.click(screen.getByRole("button", { name: "この証憑から仕訳を作る" }));

      const dialog = await screen.findByRole("dialog");
      expect(router.state.location.pathname).toBe(`/e/e1/receipts/${RECEIPT_ID}`);
      await u.type(within(dialog).getByLabelText("理由"), "金額の誤り");
      await u.click(within(dialog).getByRole("button", { name: "訂正を確定" }));

      expect(await screen.findByLabelText("1行目の金額")).toHaveValue("2000");
      expect(patches(calls).map((c) => c.body)).toEqual([
        { version: 1, amount: 2000 },
        { version: 1, amount: 2000, reason: "金額の誤り" },
      ]);
    });
  });

  it("取引年月日・金額・取引先を初期値にして、証憑の journal API へ送り、仕訳と証憑を読み直す", async () => {
    const calls = mockNewJournalApi((call) => {
      const { journal } = call.body as { journal: JournalBody };
      return ok(
        {
          journal: {
            id: uuid(9010),
            journalNo: 10,
            date: journal.date,
            fiscalPeriodId: "p2026",
            memo: journal.memo ?? null,
            status: "active",
            correctsJournalId: null,
            source: "manual",
            version: 1,
            createdAt: "2026-10-31T09:00:00.000Z",
            updatedAt: "2026-10-31T09:00:00.000Z",
            lines: [],
          },
          receipt: receiptDetail(linkedTo(10)),
        },
        201,
      );
    });
    const { queryClient } = renderNewFromReceipt();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const u = userEvent.setup();

    expect(await screen.findByLabelText("日付")).toHaveValue("2026-10-20");
    expect(screen.getByLabelText("1行目の金額")).toHaveValue("1100");
    expect(screen.getByLabelText("2行目の金額")).toHaveValue("1100");
    expect(screen.getByLabelText("メモ")).toHaveValue("合成の店");
    expect(screen.getByLabelText("1行目の取引先")).toHaveValue(partnerShop.id);

    await pickAccount(u, screen.getByLabelText("1行目の勘定科目"), "消耗品費");
    await pickAccount(u, screen.getByLabelText("2行目の勘定科目"), "普通預金");
    await u.click(screen.getByRole("button", { name: "登録" }));

    await waitFor(() => expect(posts(calls, "journal")).toHaveLength(1));
    const body = posts(calls, "journal")[0]?.body as { journal: JournalBody };
    expect(body.journal.date).toBe("2026-10-20");
    expect(body.journal.lines.map((l) => [l.side, l.accountId, l.amount])).toEqual([
      ["debit", supplies.id, 1100],
      ["credit", bank.id, 1100],
    ]);
    // 通常の仕訳の API は呼ばない
    expect(calls.some((c) => c.method === "POST" && c.path === `${ENTITY}/journals`)).toBe(false);

    expectLedgerInvalidated(invalidate);
    const result = await screen.findByRole("status", { name: "登録の結果" });
    expect(
      within(result).getByText(/仕訳 No\.10 を登録し、証憑に結びつけました/),
    ).toBeInTheDocument();
    expect(within(result).getByRole("link", { name: "証憑に戻る" })).toHaveAttribute(
      "href",
      `/e/e1/receipts/${RECEIPT_ID}`,
    );
    // 二重に登録しないよう、登録したあとは入力を閉じる
    expect(screen.queryByRole("button", { name: "登録" })).not.toBeInTheDocument();
  });

  it("すでに仕訳に結びついていれば（409 RECEIPT_ALREADY_LINKED）エラーを示す", async () => {
    mockNewJournalApi(() =>
      apiError(409, "RECEIPT_ALREADY_LINKED", "この証憑はすでに仕訳に結びついています"),
    );
    renderNewFromReceipt();
    const u = userEvent.setup();
    await screen.findByLabelText("1行目の勘定科目");
    await pickAccount(u, screen.getByLabelText("1行目の勘定科目"), "消耗品費");
    await pickAccount(u, screen.getByLabelText("2行目の勘定科目"), "普通預金");
    await u.click(screen.getByRole("button", { name: "登録" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "この証憑はすでに仕訳に結びついています",
    );
  });

  it("金額が未入力の証憑でも、金額を空にして開く", async () => {
    mockNewJournalApi(
      () => ok({}),
      receiptDetail({ amount: null, transactionDate: null, partnerName: null }),
    );
    renderNewFromReceipt();
    expect(await screen.findByLabelText("1行目の金額")).toHaveValue("");
    expect(screen.getByLabelText("メモ")).toHaveValue("");
  });
});

// ---- 仕訳の一覧・詳細の証憑 ----

const journalFixture = (journalNo: number, extra: Record<string, unknown> = {}) => ({
  id: uuid(9000 + journalNo),
  journalNo,
  date: "2026-10-20",
  fiscalPeriodId: "p2026",
  memo: null,
  status: "active",
  correctsJournalId: null,
  source: "manual",
  version: 1,
  createdAt: "2026-10-31T09:00:00.000Z",
  updatedAt: "2026-10-31T09:00:00.000Z",
  lines: [
    {
      id: uuid(9100 + journalNo),
      lineNo: 1,
      side: "debit",
      accountId: bank.id,
      subAccountId: null,
      amount: 1100,
      taxCategory: "OUT_OF_SCOPE",
      taxAmount: 0,
      partnerId: null,
      description: null,
      tagIds: [],
    },
    {
      id: uuid(9200 + journalNo),
      lineNo: 2,
      side: "credit",
      accountId: supplies.id,
      subAccountId: null,
      amount: 1100,
      taxCategory: "OUT_OF_SCOPE",
      taxAmount: 0,
      partnerId: null,
      description: null,
      tagIds: [],
    },
  ],
  ...extra,
});

describe("仕訳の一覧の証憑の印", () => {
  beforeEach(() => {
    mockApi({
      [`GET ${ENTITY}/accounts`]: () => ok({ accounts: [bank, supplies] }),
      [`GET ${ENTITY}/partners`]: () => ok({ partners: [] }),
      [`GET ${ENTITY}/tags`]: () => ok({ tags: [] }),
      [`GET ${ENTITY}/journals`]: () =>
        ok({
          journals: [
            journalFixture(2, { receiptCount: 2 }),
            journalFixture(1, { receiptCount: 0 }),
          ],
          nextCursor: null,
        }),
    });
  });

  it("証憑が結びついた仕訳にだけ、件数の印を出す", async () => {
    renderRoute(JournalsRoute, { path: "/e/$entityId/journals/", url: "/e/e1/journals" });
    const table = await screen.findByRole("table", { name: "仕訳の一覧" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(within(rows[0] as HTMLElement).getByText("証憑 2")).toBeInTheDocument();
    expect(within(rows[1] as HTMLElement).queryByText(/証憑/)).not.toBeInTheDocument();
  });
});

describe("仕訳の詳細の証憑", () => {
  const summaries: ReceiptSummary[] = [
    receiptSummary({ id: uuid(5001), partnerName: "合成の店", amount: 1100 }),
    receiptSummary({ id: uuid(5002), partnerName: null, amount: null, transactionDate: null }),
  ];

  function mockDetail(receipts: ReceiptSummary[] | undefined) {
    const journal = journalFixture(4);
    mockApi({
      [`GET ${ENTITY}/accounts`]: () => ok({ accounts: [bank, supplies] }),
      [`GET ${ENTITY}/partners`]: () => ok({ partners: [] }),
      [`GET ${ENTITY}/tags`]: () => ok({ tags: [] }),
      [`GET ${ENTITY}/tax-settings`]: () => ok({ taxSettings: [] }),
      [`GET ${ENTITY}/tax-categories`]: () =>
        ok({ taxCategories: [{ code: "OUT_OF_SCOPE", name: "対象外", kind: null }], taxRates: [] }),
      [`GET ${ENTITY}/fiscal-periods`]: () => ok({ fiscalPeriods: [] }),
      [`GET ${ENTITY}/accounts/${bank.id}/sub-accounts`]: () => ok({ subAccounts: [] }),
      [`GET ${ENTITY}/accounts/${supplies.id}/sub-accounts`]: () => ok({ subAccounts: [] }),
      [`GET ${ENTITY}/journals/${journal.id}`]: () =>
        ok({
          journal,
          correctsJournal: null,
          correctingJournals: [],
          statements: [],
          ...(receipts && { receipts }),
        }),
      [`GET ${ENTITY}/journals/${journal.id}/history`]: () => ok({ history: [] }),
    });
    return journal;
  }

  const renderDetail = (journalId: string) =>
    renderRoute(JournalDetailRoute, {
      path: "/e/$entityId/journals/$journalId",
      url: `/e/e1/journals/${journalId}`,
    });

  it("結びついた証憑を並べ、それぞれの詳細を開くリンクを付ける", async () => {
    const journal = mockDetail(summaries);
    renderDetail(journal.id);
    const list = await screen.findByRole("list", { name: "元の証憑" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("合成の店");
    expect(items[0]).toHaveTextContent("1,100");
    expect(items[1]).toHaveTextContent("未入力");
    expect(
      within(items[0] as HTMLElement).getByRole("link", { name: "証憑を開く" }),
    ).toHaveAttribute("href", `/e/e1/receipts/${uuid(5001)}`);
  });

  it("証憑がなければ何も出さない（応答に receipts がなくても）", async () => {
    const journal = mockDetail(undefined);
    renderDetail(journal.id);
    await screen.findByRole("heading", { name: "仕訳 No.4" });
    expect(screen.queryByRole("list", { name: "元の証憑" })).not.toBeInTheDocument();
  });
});
