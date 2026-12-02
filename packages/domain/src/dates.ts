/** 日付（YYYY-MM-DD）の計算。暦日だけを扱い、タイムゾーンの影響を受けないよう UTC で計算する */

import { isValidDateString } from "@trebuchet/schema";

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

const pad = (n: number, width = 2) => n.toString().padStart(width, "0");

function toUtcMs(date: string): number {
  const m = DATE_RE.exec(date);
  if (m === null) return Number.NaN;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function fromUtcMs(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** YYYY-MM-DD の形式で、実在する日付か */
export const isValidDate = isValidDateString;

export function addDays(date: string, days: number): string {
  return fromUtcMs(toUtcMs(date) + days * DAY_MS);
}

/** `to` から `from` を引いた日数（`to` が後なら正）。どちらも実在する日付 */
export function daysBetween(from: string, to: string): number {
  return Math.round((toUtcMs(to) - toUtcMs(from)) / DAY_MS);
}

/** 年度の開始日（年と開始月から） */
export function fiscalYearStart(fiscalYear: number, startMonth: number): string {
  return `${pad(fiscalYear, 4)}-${pad(startMonth)}-01`;
}

/** 開始日から1年の期間の終了日（翌年の同じ月日の前日）。開始日は月の1日を想定する */
export function oneYearEnd(startDate: string): string {
  const m = DATE_RE.exec(startDate);
  if (m === null) throw new RangeError(`不正な日付: ${startDate}`);
  return addDays(`${pad(Number(m[1]) + 1, 4)}-${m[2]}-${m[3]}`, -1);
}

// --- 月（YYYY-MM）の計算 ---

const MONTH_RE = /^(\d{4})-(\d{2})$/;

/** 月（`YYYY-MM`）を年と月（1〜12）に分ける。不正なら RangeError */
function parseMonth(month: string): { year: number; mon: number } {
  const m = MONTH_RE.exec(month);
  const mon = Number(m?.[2]);
  if (m === null || mon < 1 || mon > 12) throw new RangeError(`不正な月: ${month}`);
  return { year: Number(m[1]), mon };
}

/** 日付（`YYYY-MM-DD`）の月（`YYYY-MM`） */
export const monthOfDate = (date: string): string => date.slice(0, 7);

/** 日付（`YYYY-MM-DD`）の年（暦年） */
export const yearOfDate = (date: string): number => Number(date.slice(0, 4));

/** 日付（`YYYY-MM-DD`）または月（`YYYY-MM`）の月番号（1〜12） */
export const monthNumberOf = (date: string): number => Number(date.slice(5, 7));

const isLeapYear = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

/** その月の日数（`month` は 1〜12） */
export function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

/** `day` がその月の末日を超えるときは末日にする（31 = 末日） */
export function clampDay(year: number, month: number, day: number): number {
  return Math.min(day, daysInMonth(year, month));
}

/** 月（`YYYY-MM`）の通し番号（年 × 12 + 月 - 1）。月の大小・差の計算に使う */
export function monthIndex(month: string): number {
  const { year, mon } = parseMonth(month);
  return year * 12 + mon - 1;
}

/** `monthIndex` の逆（`YYYY-MM`） */
export function monthAtIndex(index: number): string {
  return `${pad(Math.floor(index / 12), 4)}-${pad((index % 12) + 1)}`;
}

/** 月（`YYYY-MM`）の `months` か月後の月。年をまたぐ（12 月 + 1 か月 = 翌年 1 月） */
export function addMonths(month: string, months: number): string {
  return monthAtIndex(monthIndex(month) + months);
}

/**
 * 日付（`YYYY-MM-DD`）の `months` か月後（負なら前）の日付。その月に同じ日がなければ月末に丸める
 * （1/31 + 1 か月 = 2/28 か 2/29）。不正な日付は RangeError（010/R2。`addMonths` は `YYYY-MM` 用）
 */
export function addMonthsToDate(date: string, months: number): string {
  const m = DATE_RE.exec(date);
  if (m === null) throw new RangeError(`不正な日付: ${date}`);
  return dateInMonth(addMonths(`${m[1]}-${m[2]}`, months), Number(m[3]));
}

const isWeekend = (ms: number): boolean => {
  const dow = new Date(ms).getUTCDay();
  return dow === 0 || dow === 6;
};

/**
 * 土日を除く営業日を `days` 日分進めた（負なら戻した）日付。祝日は除かない（010/R2）。
 * 0 は日付のまま。土日から数えるときは、次（前）の平日が 1 営業日目
 */
export function addBusinessDays(date: string, days: number): string {
  let ms = toUtcMs(date);
  if (Number.isNaN(ms)) throw new RangeError(`不正な日付: ${date}`);
  const step = days < 0 ? -DAY_MS : DAY_MS;
  for (let left = Math.abs(days); left > 0; ) {
    ms += step;
    if (!isWeekend(ms)) left--;
  }
  return fromUtcMs(ms);
}

/**
 * 月（`YYYY-MM`）の `day` 日を `YYYY-MM-DD` で返す。その月の末日を超えるときは末日にする
 * （`day` は 1〜28 または 31 = 末日）
 */
export function dateInMonth(month: string, day: number): string {
  const { year, mon } = parseMonth(month);
  return `${pad(year, 4)}-${pad(mon)}-${pad(clampDay(year, mon, day))}`;
}

/** 月（`YYYY-MM`）の末日を `YYYY-MM-DD` で返す */
export function monthEnd(month: string): string {
  return dateInMonth(month, 31);
}

// --- 和暦・西暦の日付の文字列 ---

/** 元号。`first`〜`last` が元号の期間（西暦の日付）、`base` は元年の西暦 */
const ERAS = [
  { names: ["令和", "R"], base: 2019, first: "2019-05-01", last: "9999-12-31" },
  { names: ["平成", "H"], base: 1989, first: "1989-01-08", last: "2019-04-30" },
] as const;

// 西暦の年は 4 桁か 2 桁（2 桁は 2000 年代。`'26.11.6` のように先頭に ' を付けてもよい）
const WESTERN_DATE_TEXT_RE = /^['’]?(\d{4}|\d{2})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/;
const ERA_DATE_TEXT_RE = /^(令和|平成|R|H)(元|\d{1,2})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/i;
/** 曜日の飾り（`(金)`・`(金曜日)`・`金曜日`・`(Fri)`・`Friday`。NFKC の後なので括弧は半角）。日付と合っているかは見ない */
const WEEKDAY_TEXT_RE =
  /\(\s*(?:[月火水木金土日]曜?日?|(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?)\s*\)|[月火水木金土日]曜日|(?<![a-z])(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?(?![a-z])/gi;
/** 末尾の時刻（`14:23`・`14:23:05`・`14時23分`・`14時23分05秒`）。日付との間は空白か T（日・曜日の直後なら無くてもよい） */
const TIME_TAIL_RE =
  /(?:\s*[Tt]\s*|\s+|(?<=\D))(\d{1,2})(?::(\d{2})(?::(\d{2}))?|時(?:(\d{1,2})分(?:(\d{1,2})秒)?)?)\s*$/;

/** 時刻の飾りとして読める値（時 0〜23、分・秒 0〜59）か */
function isTimeOfDay(hour: string, minute = "0", second = "0"): boolean {
  return Number(hour) <= 23 && Number(minute) <= 59 && Number(second) <= 59;
}

/**
 * 証憑に書かれた日付の表記を `YYYY-MM-DD` にする。西暦（`2026-11-06`・`2026/11/6`・`2026.11.6`・
 * `2026年11月6日`。2 桁の年 `26/11/06`・`'26.11.6` は 2000 年代）と令和・平成（`令和8年11月6日`・
 * `令和元年5月1日`・`R8.11.6`・`H31.4.30`。2 桁の `令和08年` は和暦）を読む。末尾の曜日（`(金)`・`金曜日`・
 * `(Fri)`）と時刻（`14:23`・`14:23:05`・`14時23分`。日付との間は空白か T）、前後の空白は無視する。
 * 全角の数字・英字と空白は許す。元号の期間の外（令和元年 4/30、平成 31 年 5/1 など）、存在しない日付、
 * 範囲外の時刻、年・月・日がそろわない表記は null（推測しない。010/FR-016）
 */
export function normalizeDateText(text: string): string | null {
  let rest = text
    .normalize("NFKC")
    .replace(WEEKDAY_TEXT_RE, " ")
    .replace(/^[\s,、]+|[\s,、]+$/g, "");
  const time = TIME_TAIL_RE.exec(rest);
  if (time !== null) {
    const [, hour, minute, second, kanjiMinute, kanjiSecond] = time;
    if (!isTimeOfDay(hour ?? "0", minute ?? kanjiMinute, second ?? kanjiSecond)) return null;
    rest = rest.slice(0, time.index);
  }
  const s = rest.replace(/\s+/g, "");
  const western = WESTERN_DATE_TEXT_RE.exec(s);
  if (western !== null) {
    const yearText = western[1] as string;
    const year = yearText.length === 2 ? 2000 + Number(yearText) : Number(yearText);
    const date = `${pad(year, 4)}-${pad(Number(western[2]))}-${pad(Number(western[3]))}`;
    return isValidDate(date) ? date : null;
  }
  const era = ERA_DATE_TEXT_RE.exec(s);
  if (era === null) return null;
  const name = era[1]?.toUpperCase();
  const def = ERAS.find((e) => e.names.some((n) => n === name));
  const yearText = era[2];
  if (def === undefined || yearText === undefined) return null;
  const eraYear = yearText === "元" ? 1 : Number(yearText);
  if (eraYear < 1) return null;
  const date = `${pad(def.base + eraYear - 1, 4)}-${pad(Number(era[3]))}-${pad(Number(era[4]))}`;
  return isValidDate(date) && date >= def.first && date <= def.last ? date : null;
}
