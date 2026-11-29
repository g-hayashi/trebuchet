import type { JournalNames } from "../../src/export/journals.ts";
import type { Journal, JournalLine } from "../../src/types.ts";
import { NOW } from "../test-dates.ts";

/** 書き出しのテストが共有する仕訳・名前の準備（名前はすべて合成） */
export const NAMES: JournalNames = {
  account: (id) => `科目[${id}]`,
  subAccount: (id) => `補助[${id}]`,
  partner: (id) => `取引先[${id}]`,
  tag: (id) => `タグ[${id}]`,
};

export function makeLine(over: Partial<JournalLine> = {}): JournalLine {
  return {
    id: "line-1",
    lineNo: 1,
    side: "debit",
    accountId: "a1",
    subAccountId: null,
    amount: 1000,
    taxCategory: "OUT_OF_SCOPE",
    taxAmount: 0,
    partnerId: null,
    description: null,
    tagIds: [],
    ...over,
  };
}

export function makeJournal(over: Partial<Journal> = {}): Journal {
  return {
    id: "j1",
    journalNo: 1,
    date: "2026-03-01",
    fiscalPeriodId: "period-1",
    memo: null,
    status: "active",
    correctsJournalId: null,
    source: "manual",
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
    lines: [
      makeLine({ id: "l1", lineNo: 1, side: "debit", accountId: "a1" }),
      makeLine({ id: "l2", lineNo: 2, side: "credit", accountId: "a2" }),
    ],
    ...over,
  };
}

/** CSV（BOM・CRLF）を行と列に分ける（引用符・改行を含まない値だけのテスト用） */
export function simpleRows(text: string): string[][] {
  return text
    .replace(/^﻿/, "")
    .split("\r\n")
    .filter((line) => line !== "")
    .map((line) => line.split(","));
}
