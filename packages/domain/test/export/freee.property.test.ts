import { TaxCategoryCode } from "@trebuchet/schema";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { type FreeeNames, toFreeeJournalCsv } from "../../src/export/freee.ts";
import { JOURNAL_COLUMN_NAMES, JOURNAL_COLUMNS } from "../../src/import/freee/columns.ts";
import { proposeMappings } from "../../src/import/freee/mapping.ts";
import {
  type FreeeJournalLine,
  groupFreeeJournals,
  normalizeName,
  readFreeeFile,
} from "../../src/import/freee/read.ts";
import type { TaxMapping } from "../../src/import/types.ts";
import { FREEE_TAX_PROPOSALS } from "../../src/seed/freee-aliases.ts";
import { TAX_CATEGORIES } from "../../src/seed/tax-categories.ts";
import type { Journal, JournalLine, Side } from "../../src/types.ts";
import {
  accountSetArb,
  balancedLinesArb,
  dateInPeriodArb,
  makeFiscalPeriod,
} from "../arbitraries.ts";

/**
 * freee 形式の書き出しを、このアプリの freee 取込（readFreeeFile → groupFreeeJournals）で読み戻す（016、INV-14 の逆向き）
 */

const MAPPED_TAX = [...new Set(Object.values(FREEE_TAX_PROPOSALS))];
const UNMAPPED_TAX = TaxCategoryCode.options.filter((c) => !MAPPED_TAX.includes(c));

/** encodeCsv の数式注入の対策（先頭に ' を付ける）を経た後の値。取込は ' を外さない */
const FORMULA_PREFIX = /^[=+\-@\t\r]/;
const afterCsv = (s: string) => (FORMULA_PREFIX.test(s) ? `'${s}` : s);
const optionalName = (s: string | undefined) => {
  if (s === undefined) return undefined;
  const n = normalizeName(afterCsv(s));
  return n === "" ? undefined : n;
};

const SPECIAL_TEXTS = [
  "-値引き",
  "=SUM(A1:A2)",
  "+81",
  "@user",
  "\tタブ",
  "\r改行",
  "a,b",
  '"引用"',
  "1行目\r\n2行目",
  "ＡＢＣ　商店",
  "㈱テスト",
  "  前後の空白  ",
  "'先頭の引用符",
];
const textArb = fc.oneof(
  fc.string({ unit: "grapheme", maxLength: 12 }),
  fc.constantFrom(...SPECIAL_TEXTS),
);
const nameArb = textArb.filter((s) => normalizeName(s) !== "");

type Fixture = { journals: Journal[]; names: FreeeNames };

const lineExtraArb = (taxCategories: readonly TaxCategoryCode[]) =>
  fc.record({
    accountName: nameArb,
    subAccountName: fc.option(nameArb, { nil: undefined }),
    partnerName: fc.option(nameArb, { nil: undefined }),
    description: fc.option(textArb, { nil: null }),
    taxCategory: fc.constantFrom(...taxCategories),
    taxRatio: fc.double({ min: 0, max: 1, noNaN: true }),
  });

const period = makeFiscalPeriod(2026);

/** 有効・取消の仕訳と、ID → 名前。行の ID は仕訳・行ごとに別にし、名前を独立に生成する */
function fixtureArb(
  taxCategories: readonly TaxCategoryCode[] = TaxCategoryCode.options,
): fc.Arbitrary<Fixture> {
  const journalArb = accountSetArb.chain(balancedLinesArb).chain((drafts) =>
    fc.record({
      date: dateInPeriodArb(period),
      journalNo: fc.integer({ min: 1, max: 99_999 }),
      status: fc.constantFrom("active" as const, "voided" as const),
      memo: fc.option(textArb, { nil: null }),
      order: fc.shuffledSubarray(
        drafts.map((_, i) => i),
        { minLength: drafts.length, maxLength: drafts.length },
      ),
      extras: fc.array(lineExtraArb(taxCategories), {
        minLength: drafts.length,
        maxLength: drafts.length,
      }),
      drafts: fc.constant(drafts),
    }),
  );
  return fc.array(journalArb, { maxLength: 6 }).map((specs) => {
    const accounts = new Map<string, string>();
    const subAccounts = new Map<string, string>();
    const partners = new Map<string, string>();
    const journals = specs.map((spec, j): Journal => {
      const id = `journal-${j}`;
      // 行番号は借方・貸方の混ざった順にする（order で並べ替える）
      const lines = spec.order.map((draftIndex, k): JournalLine => {
        const draft = spec.drafts[draftIndex];
        const extra = spec.extras[draftIndex];
        if (draft === undefined || extra === undefined) throw new Error("行がない");
        const key = `${j}-${k}`;
        accounts.set(`acc-${key}`, extra.accountName);
        if (extra.subAccountName !== undefined) subAccounts.set(`sub-${key}`, extra.subAccountName);
        if (extra.partnerName !== undefined) partners.set(`partner-${key}`, extra.partnerName);
        return {
          id: `line-${key}`,
          lineNo: k + 1,
          side: draft.side,
          accountId: `acc-${key}`,
          subAccountId: extra.subAccountName === undefined ? null : `sub-${key}`,
          amount: draft.amount,
          taxCategory: extra.taxCategory,
          taxAmount: Math.floor(draft.amount * extra.taxRatio),
          partnerId: extra.partnerName === undefined ? null : `partner-${key}`,
          description: extra.description,
          tagIds: [],
        };
      });
      return {
        id,
        journalNo: spec.journalNo,
        date: spec.date,
        fiscalPeriodId: period.id,
        memo: spec.memo,
        status: spec.status,
        correctsJournalId: null,
        source: "manual",
        version: 1,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        lines,
      };
    });
    const names: FreeeNames = {
      account: (id) => accounts.get(id) ?? "",
      subAccount: (id) => subAccounts.get(id),
      partner: (id) => partners.get(id),
    };
    return { journals, names };
  });
}

function readBack(csv: string) {
  const file = readFreeeFile(new TextEncoder().encode(csv));
  if (!file.ok) throw new Error(JSON.stringify(file.error));
  expect(file.value.kind).toBe("journal");
  return groupFreeeJournals(file.value);
}

const sideOf = <T extends { side: Side }>(lines: readonly T[], side: Side): T[] =>
  lines.filter((l) => l.side === side);

/** 元の行を、読み戻したときに期待する形にする */
function expectedLine(line: JournalLine, names: FreeeNames) {
  return {
    side: line.side,
    accountName: normalizeName(afterCsv(names.account(line.accountId))),
    subAccountName:
      line.subAccountId === null ? undefined : optionalName(names.subAccount(line.subAccountId)),
    amount: line.amount,
    taxAmount: line.taxAmount,
    partnerName: line.partnerId === null ? undefined : optionalName(names.partner(line.partnerId)),
    description: afterCsv(line.description ?? ""),
  };
}

const comparable = (l: FreeeJournalLine) => ({
  side: l.side,
  accountName: l.accountName,
  subAccountName: l.subAccountName,
  amount: l.amount,
  taxAmount: l.taxAmount,
  partnerName: l.partnerName,
  description: l.description,
});

/**
 * 書き出して読み戻し、rejected が空で、有効な仕訳の日付・貸借・科目・補助科目・金額・取引先・摘要・備考が元と一致し、
 * 税区分の名前が取込の対応（proposeMappings。saved は保存済みの税区分の対応）で元の区分に戻ることを確かめる
 */
function assertRoundTrip({ journals, names }: Fixture, savedTaxes: readonly TaxMapping[]) {
  const { journals: read, rejected } = readBack(toFreeeJournalCsv(journals, names));
  expect(rejected).toEqual([]);
  const taxNames = read.flatMap((r) => r.lines.map((l) => l.taxName));
  const { taxes } = proposeMappings(
    { accounts: [], taxes: taxNames },
    { accounts: [], taxes: savedTaxes },
    [],
    [],
    TAX_CATEGORIES,
  );
  const taxOf = (name: string) => taxes.find((t) => t.sourceName === name)?.taxCategory;
  const active = journals.filter((j) => j.status === "active");
  expect(read.map((r) => r.freeeJournalId).sort()).toEqual(active.map((j) => j.id).sort());
  for (const journal of active) {
    const r = read.find((x) => x.freeeJournalId === journal.id);
    if (r === undefined) throw new Error("読み戻せない");
    expect(r.date).toBe(journal.date);
    expect(r.freeeJournalNo).toBe(String(journal.journalNo));
    const memo = journal.memo === null ? "" : afterCsv(journal.memo).trim();
    expect(r.memo).toBe(memo === "" ? undefined : memo);
    const original = [...journal.lines].sort((a, b) => a.lineNo - b.lineNo);
    for (const side of ["debit", "credit"] as const) {
      const want = sideOf(original, side);
      const got = sideOf(r.lines, side);
      expect(got.map(comparable)).toEqual(want.map((l) => expectedLine(l, names)));
      expect(got.map((l) => taxOf(l.taxName))).toEqual(want.map((l) => l.taxCategory));
    }
  }
}

/** FREEE_TAX_PROPOSALS に逆引きがない区分の、表示名（TAX_CATEGORIES）→ 区分の保存済みの対応 */
const SAVED_FOR_UNMAPPED: TaxMapping[] = TAX_CATEGORIES.filter((c) =>
  UNMAPPED_TAX.includes(c.code),
).map((c) => ({ sourceName: c.name, taxCategory: c.code }));

describe("toFreeeJournalCsv（016）", () => {
  it("逆引きがある区分だけの仕訳は、保存済みの対応がなくても読み戻せ、元と一致する", () => {
    fc.assert(fc.property(fixtureArb(MAPPED_TAX), (fixture) => assertRoundTrip(fixture, [])));
  });

  it("全区分の仕訳は、逆引きがない区分の保存済みの対応を与えれば読み戻せ、元と一致する", () => {
    expect(UNMAPPED_TAX.length).toBeGreaterThan(0);
    fc.assert(fc.property(fixtureArb(), (fixture) => assertRoundTrip(fixture, SAVED_FOR_UNMAPPED)));
  });

  it("取消の仕訳は出さない", () => {
    fc.assert(
      fc.property(fixtureArb(), ({ journals, names }) => {
        const csv = toFreeeJournalCsv(journals, names);
        for (const j of journals.filter((x) => x.status === "voided")) {
          expect(csv).not.toContain(j.id);
        }
      }),
    );
  });

  it("BOM 付き UTF-8・CRLF で、ヘッダは取込の列名", () => {
    const csv = toFreeeJournalCsv([], {
      account: () => "",
      subAccount: () => undefined,
      partner: () => undefined,
    });
    expect(csv).toBe(`${String.fromCharCode(0xfeff)}${JOURNAL_COLUMN_NAMES.join(",")}\r\n`);
  });

  it("逆引きがない税区分は区分の表示名にする（取込は読めるが、保存済みの対応がなければ未定）", () => {
    for (const taxCategory of UNMAPPED_TAX) {
      const journal: Journal = {
        id: "j1",
        journalNo: 1,
        date: "2026-03-31",
        fiscalPeriodId: period.id,
        memo: null,
        status: "active",
        correctsJournalId: null,
        source: "manual",
        version: 1,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        lines: [
          {
            id: "l1",
            lineNo: 1,
            side: "debit",
            accountId: "a",
            subAccountId: null,
            amount: 100,
            taxCategory,
            taxAmount: 0,
            partnerId: null,
            description: null,
            tagIds: [],
          },
          {
            id: "l2",
            lineNo: 2,
            side: "credit",
            accountId: "b",
            subAccountId: null,
            amount: 100,
            taxCategory: "OUT_OF_SCOPE",
            taxAmount: 0,
            partnerId: null,
            description: null,
            tagIds: [],
          },
        ],
      };
      const csv = toFreeeJournalCsv([journal], {
        account: (id) => (id === "a" ? "仕入高" : "現金"),
        subAccount: () => undefined,
        partner: () => undefined,
      });
      const file = readFreeeFile(new TextEncoder().encode(csv));
      if (!file.ok) throw new Error("読めない");
      const label = TAX_CATEGORIES.find((c) => c.code === taxCategory)?.name;
      expect(file.value.rows[0]?.[JOURNAL_COLUMNS.debit.taxCategory]).toBe(label);
      expect(file.value.rows[0]?.[JOURNAL_COLUMNS.credit.taxCategory]).toBe("対象外");
      expect(groupFreeeJournals(file.value).rejected).toEqual([]);
      const { taxes } = proposeMappings(
        { accounts: [], taxes: [label ?? ""] },
        { accounts: [], taxes: [] },
        [],
        [],
        TAX_CATEGORIES,
      );
      expect(taxes).toEqual([{ sourceName: label, status: "unmapped" }]);
    }
  });

  it("日付は YYYY/MM/DD、仕訳は日付・仕訳番号の順", () => {
    const base = (id: string, journalNo: number, date: string): Journal => ({
      id,
      journalNo,
      date,
      fiscalPeriodId: period.id,
      memo: null,
      status: "active",
      correctsJournalId: null,
      source: "manual",
      version: 1,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      lines: [
        {
          id: `${id}-1`,
          lineNo: 1,
          side: "debit",
          accountId: "a",
          subAccountId: null,
          amount: 1,
          taxCategory: "OUT_OF_SCOPE",
          taxAmount: 0,
          partnerId: null,
          description: null,
          tagIds: [],
        },
        {
          id: `${id}-2`,
          lineNo: 2,
          side: "credit",
          accountId: "b",
          subAccountId: null,
          amount: 1,
          taxCategory: "OUT_OF_SCOPE",
          taxAmount: 0,
          partnerId: null,
          description: null,
          tagIds: [],
        },
      ],
    });
    const csv = toFreeeJournalCsv(
      [base("j3", 3, "2026-02-01"), base("j2", 2, "2026-01-05"), base("j1", 1, "2026-01-05")],
      { account: (id) => id, subAccount: () => undefined, partner: () => undefined },
    );
    const file = readFreeeFile(new TextEncoder().encode(csv));
    if (!file.ok) throw new Error("読めない");
    expect(
      file.value.rows.map((r) => [r[JOURNAL_COLUMNS.journalId], r[JOURNAL_COLUMNS.date]]),
    ).toEqual([
      ["j1", "2026/01/05"],
      ["j2", "2026/01/05"],
      ["j3", "2026/02/01"],
    ]);
  });
});
