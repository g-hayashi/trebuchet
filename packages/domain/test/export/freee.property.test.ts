import { TaxCategoryCode } from "@trebuchet/schema";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  FREEE_IMPORT_COLUMNS,
  type FreeeNames,
  freeeTaxName,
  toFreeeJournalCsv,
} from "../../src/export/freee.ts";
import { decodeText, parseCsv } from "../../src/import/csv.ts";
import { normalizeName } from "../../src/import/freee/read.ts";
import { FREEE_TAX_PROPOSALS } from "../../src/seed/freee-aliases.ts";
import type { Journal, JournalLine } from "../../src/types.ts";
import {
  accountSetArb,
  balancedLinesArb,
  dateInPeriodArb,
  makeFiscalPeriod,
} from "../arbitraries.ts";
import { makeJournal, makeLine, NAMES } from "./export-fixtures.ts";

/**
 * freee の「他社会計ソフト仕訳のインポート」の形式（016）。CSV を parseCsv で読み、元の仕訳と比べる
 */

/** freee の取込が求める列（この表記・この順） */
const EXPECTED_HEADER = [
  "[表題行]",
  "日付",
  "伝票番号",
  "決算整理仕訳",
  "借方勘定科目",
  "借方補助科目",
  "借方取引先",
  "借方税区分",
  "借方金額",
  "借方税額",
  "借方メモタグ",
  "貸方勘定科目",
  "貸方補助科目",
  "貸方取引先",
  "貸方税区分",
  "貸方金額",
  "貸方税額",
  "貸方メモタグ",
  "摘要",
];

/** encodeCsv の数式注入の対策（先頭に ' を付ける）を経た後の値 */
const FORMULA_PREFIX = /^[=+\-@\t\r]/;
const afterCsv = (s: string) => (FORMULA_PREFIX.test(s) ? `'${s}` : s);

const SPECIAL_TEXTS = [
  "-値引き",
  "=SUM(A1:A2)",
  "+81",
  "@user",
  "\tタブ",
  "a,b",
  '"引用"',
  "1行目\r\n2行目",
  "ＡＢＣ　商店",
  "  前後の空白  ",
];
const textArb = fc.oneof(
  fc.string({ unit: "grapheme", maxLength: 12 }),
  fc.constantFrom(...SPECIAL_TEXTS),
);
const nameArb = textArb.filter((s) => normalizeName(s) !== "");

type Fixture = { journals: Journal[]; names: FreeeNames };

const lineExtraArb = fc.record({
  accountName: nameArb,
  subAccountName: fc.option(nameArb, { nil: undefined }),
  partnerName: fc.option(nameArb, { nil: undefined }),
  description: fc.option(textArb, { nil: null }),
  tagNames: fc.array(nameArb, { maxLength: 3 }),
  taxCategory: fc.constantFrom(...TaxCategoryCode.options),
  taxRatio: fc.double({ min: 0, max: 1, noNaN: true }),
});

const period = makeFiscalPeriod(2026);

/** 有効・取消の仕訳と、ID → 名前。仕訳番号は仕訳ごとに別。行の ID は仕訳・行ごとに別にし、名前を独立に生成する */
const fixtureArb: fc.Arbitrary<Fixture> = (() => {
  const journalArb = accountSetArb.chain(balancedLinesArb).chain((drafts) =>
    fc.record({
      date: dateInPeriodArb(period),
      status: fc.constantFrom("active" as const, "voided" as const),
      memo: fc.option(textArb, { nil: null }),
      order: fc.shuffledSubarray(
        drafts.map((_, i) => i),
        { minLength: drafts.length, maxLength: drafts.length },
      ),
      extras: fc.array(lineExtraArb, { minLength: drafts.length, maxLength: drafts.length }),
      drafts: fc.constant(drafts),
    }),
  );
  return fc
    .tuple(
      fc.array(journalArb, { maxLength: 6 }),
      fc.uniqueArray(fc.integer({ min: 1, max: 99_999 }), { minLength: 6, maxLength: 6 }),
    )
    .map(([specs, journalNos]) => {
      const accounts = new Map<string, string>();
      const subAccounts = new Map<string, string>();
      const partners = new Map<string, string>();
      const tags = new Map<string, string>();
      const journals = specs.map((spec, j): Journal => {
        // 行番号は借方・貸方の混ざった順にする（order で並べ替える）
        const lines = spec.order.map((draftIndex, k): JournalLine => {
          const draft = spec.drafts[draftIndex];
          const extra = spec.extras[draftIndex];
          if (draft === undefined || extra === undefined) throw new Error("行がない");
          const key = `${j}-${k}`;
          accounts.set(`acc-${key}`, extra.accountName);
          if (extra.subAccountName !== undefined)
            subAccounts.set(`sub-${key}`, extra.subAccountName);
          if (extra.partnerName !== undefined) partners.set(`partner-${key}`, extra.partnerName);
          const tagIds = extra.tagNames.map((name, t) => {
            tags.set(`tag-${key}-${t}`, name);
            return `tag-${key}-${t}`;
          });
          return makeLine({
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
            tagIds,
          });
        });
        return makeJournal({
          id: `journal-${j}`,
          journalNo: journalNos[j] ?? j + 1,
          date: spec.date,
          fiscalPeriodId: period.id,
          memo: spec.memo,
          status: spec.status,
          lines,
        });
      });
      const names: FreeeNames = {
        account: (id) => accounts.get(id) ?? "",
        subAccount: (id) => subAccounts.get(id),
        partner: (id) => partners.get(id),
        tag: (id) => tags.get(id),
      };
      return { journals, names };
    });
})();

/** CSV を BOM を除いて読み、ヘッダと列名 → 値の行にする */
function read(csv: string): { header: string[]; rows: Record<string, string>[] } {
  const [header = [], ...data] = parseCsv(decodeText(new TextEncoder().encode(csv)).text);
  return {
    header,
    rows: data.map((cells) => Object.fromEntries(header.map((h, i) => [h, cells[i] ?? ""]))),
  };
}

const SIDES = [
  ["debit", "借方"],
  ["credit", "貸方"],
] as const;

/** 明細の比較の形（JSON の文字列にして多重集合として並べ替える） */
type LineKey = {
  side: string;
  account: string;
  subAccount: string;
  partner: string;
  tax: string;
  amount: number;
  taxAmount: number;
  tags: string;
};

const text = (s: string | null | undefined) => afterCsv(s ?? "");

/** 元の明細から、CSV に出るはずの値 */
function expectedKey(line: JournalLine, names: FreeeNames): string {
  const tags = line.tagIds.flatMap((id) => names.tag(id) ?? []).join(",");
  const key: LineKey = {
    side: line.side,
    account: text(names.account(line.accountId)),
    subAccount: line.subAccountId === null ? "" : text(names.subAccount(line.subAccountId)),
    partner: line.partnerId === null ? "" : text(names.partner(line.partnerId)),
    tax: freeeTaxName(line.taxCategory),
    amount: line.amount,
    taxAmount: line.taxAmount,
    tags: text(tags),
  };
  return JSON.stringify(key);
}

/** 仕訳の摘要: メモ。メモが空なら明細の摘要（空を除き、重複を除いて行番号の順）を「 / 」でつなぐ */
function expectedDescription(journal: Journal): string {
  if (journal.memo !== null && journal.memo !== "") return text(journal.memo);
  const lines = [...journal.lines].sort((a, b) => a.lineNo - b.lineNo);
  const descriptions = lines.flatMap((l) =>
    l.description === null || l.description === "" ? [] : [l.description],
  );
  return text([...new Set(descriptions)].join(" / "));
}

/** CSV の行の片側から明細を復元する。勘定科目が空の側は明細がない */
function rowKey(row: Record<string, string>, side: "debit" | "credit", p: string) {
  if ((row[`${p}勘定科目`] ?? "") === "") return undefined;
  const key: LineKey = {
    side,
    account: row[`${p}勘定科目`] ?? "",
    subAccount: row[`${p}補助科目`] ?? "",
    partner: row[`${p}取引先`] ?? "",
    tax: row[`${p}税区分`] ?? "",
    amount: Number(row[`${p}金額`]),
    taxAmount: Number(row[`${p}税額`]),
    tags: row[`${p}メモタグ`] ?? "",
  };
  return JSON.stringify(key);
}

function groupByVoucher(rows: readonly Record<string, string>[]) {
  const groups = new Map<string, Record<string, string>[]>();
  for (const row of rows) {
    const no = row.伝票番号 ?? "";
    groups.set(no, [...(groups.get(no) ?? []), row]);
  }
  return groups;
}

const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

describe("toFreeeJournalCsv（016、freee の他社会計ソフト仕訳のインポート）", () => {
  it("ヘッダは freee の取込の列名と完全に一致する", () => {
    fc.assert(
      fc.property(fixtureArb, ({ journals, names }) => {
        expect(read(toFreeeJournalCsv(journals, names)).header).toEqual(EXPECTED_HEADER);
      }),
    );
    expect(FREEE_IMPORT_COLUMNS).toEqual(EXPECTED_HEADER);
  });

  it("伝票番号ごとに借方金額の合計と貸方金額の合計が一致し、日付は YYYY/MM/DD で元の仕訳の日付", () => {
    fc.assert(
      fc.property(fixtureArb, ({ journals, names }) => {
        const { rows } = read(toFreeeJournalCsv(journals, names));
        for (const [no, group] of groupByVoucher(rows)) {
          expect(no).toMatch(/^\d+$/);
          const journal = journals.find((j) => String(j.journalNo) === no);
          if (journal === undefined) throw new Error(`元の仕訳がない: ${no}`);
          const amounts = (p: string) =>
            group.flatMap((r) => (r[`${p}金額`] === "" ? [] : [Number(r[`${p}金額`])]));
          expect(sum(amounts("借方"))).toBe(sum(amounts("貸方")));
          for (const r of group) {
            expect(r["[表題行]"]).toBe("[明細行]");
            expect(r.日付).toMatch(/^\d{4}\/\d{2}\/\d{2}$/);
            expect(r.日付).toBe(journal.date.replaceAll("-", "/"));
          }
        }
      }),
    );
  });

  it("伝票番号ごとに、明細（貸借・科目・補助科目・取引先・税区分・金額・税額・タグ）の多重集合が元の仕訳と一致し、摘要は全行で同じ。取消の仕訳は出ない", () => {
    fc.assert(
      fc.property(fixtureArb, ({ journals, names }) => {
        const { rows } = read(toFreeeJournalCsv(journals, names));
        const groups = groupByVoucher(rows);
        const active = journals.filter((j) => j.status === "active");
        expect([...groups.keys()].sort()).toEqual(active.map((j) => String(j.journalNo)).sort());
        for (const journal of active) {
          const group = groups.get(String(journal.journalNo)) ?? [];
          const got = group.flatMap((r) => SIDES.flatMap(([side, p]) => rowKey(r, side, p) ?? []));
          const want = journal.lines.map((l) => expectedKey(l, names));
          expect(got.sort()).toEqual(want.sort());
          const description = expectedDescription(journal);
          expect(group.map((r) => r.摘要)).toEqual(group.map(() => description));
          // 1 行に借方・貸方を 1 つずつ。行数は多い側の明細の数
          const count = (side: string) => journal.lines.filter((l) => l.side === side).length;
          expect(group).toHaveLength(Math.max(count("debit"), count("credit")));
        }
      }),
    );
  });

  it("借方と貸方の行数が違う複合仕訳は、少ない側を空欄にする", () => {
    const journal = makeJournal({
      journalNo: 12,
      date: "2026-03-05",
      lines: [
        makeLine({ id: "l1", lineNo: 1, side: "debit", accountId: "a1", amount: 700 }),
        makeLine({ id: "l2", lineNo: 2, side: "debit", accountId: "a2", amount: 300 }),
        makeLine({ id: "l3", lineNo: 3, side: "credit", accountId: "a3", amount: 1000 }),
      ],
    });
    const { rows } = read(toFreeeJournalCsv([journal], NAMES));
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => [r.日付, r.伝票番号, r.借方勘定科目, r.借方金額])).toEqual([
      ["2026/03/05", "12", "科目[a1]", "700"],
      ["2026/03/05", "12", "科目[a2]", "300"],
    ]);
    expect(rows[0]?.貸方勘定科目).toBe("科目[a3]");
    expect(rows[0]?.貸方金額).toBe("1000");
    const second = rows[1] ?? {};
    for (const column of EXPECTED_HEADER.filter((h) => h.startsWith("貸方"))) {
      expect(second[column]).toBe("");
    }
  });

  it("摘要は仕訳のメモ。メモが空なら明細の摘要を重複を除いて「 / 」でつなぐ。タグは「,」でつなぐ。決算整理仕訳は空", () => {
    const lines = [
      makeLine({ id: "l1", lineNo: 1, side: "debit", description: "文具", tagIds: ["t1", "t2"] }),
      makeLine({ id: "l2", lineNo: 2, side: "credit", accountId: "a2", description: "文具" }),
      makeLine({ id: "l3", lineNo: 3, side: "credit", accountId: "a3", description: null }),
      makeLine({ id: "l4", lineNo: 4, side: "credit", accountId: "a4", description: "送料" }),
    ];
    const withMemo = read(
      toFreeeJournalCsv([makeJournal({ memo: "仕訳のメモ", lines })], NAMES),
    ).rows;
    expect(withMemo.map((r) => r.摘要)).toEqual(["仕訳のメモ", "仕訳のメモ", "仕訳のメモ"]);
    const rows = read(toFreeeJournalCsv([makeJournal({ memo: null, lines })], NAMES)).rows;
    expect(rows.map((r) => r.摘要)).toEqual(["文具 / 送料", "文具 / 送料", "文具 / 送料"]);
    expect(rows[0]?.借方メモタグ).toBe("タグ[t1],タグ[t2]");
    expect(rows[0]?.貸方メモタグ).toBe("");
    expect(rows[0]?.決算整理仕訳).toBe("");
  });

  it("摘要が 1,024 文字を超えても切り詰めない（freee の上限。現状の扱いの記録）", () => {
    const memo = "あ".repeat(1025);
    const [row] = read(toFreeeJournalCsv([makeJournal({ memo })], NAMES)).rows;
    expect(row?.摘要).toBe(memo);
  });

  it("税区分は freee の表記（軽減税率は全角の括弧）で、取込の初期案で元の区分に戻る", () => {
    expect(freeeTaxName("SALES_8R")).toBe("課税売上8%（軽）");
    expect(freeeTaxName("PURCHASE_8R")).toBe("課対仕入8%（軽）");
    for (const code of new Set(Object.values(FREEE_TAX_PROPOSALS))) {
      expect(FREEE_TAX_PROPOSALS[normalizeName(freeeTaxName(code))]).toBe(code);
    }
    expect(freeeTaxName("EXEMPT")).toBe("非課税");
    expect(freeeTaxName("NON_TAXABLE")).toBe("不課税");
  });

  it("仕訳は日付・仕訳番号の順", () => {
    const j = (id: string, journalNo: number, date: string) => makeJournal({ id, journalNo, date });
    const csv = toFreeeJournalCsv(
      [j("j3", 3, "2026-02-01"), j("j2", 2, "2026-01-05"), j("j1", 1, "2026-01-05")],
      NAMES,
    );
    expect(read(csv).rows.map((r) => [r.伝票番号, r.日付])).toEqual([
      ["1", "2026/01/05"],
      ["2", "2026/01/05"],
      ["3", "2026/02/01"],
    ]);
  });
});
