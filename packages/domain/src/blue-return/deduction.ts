import type { TaxParameter, TaxParameterKey } from "../types.ts";
import { resolveTaxParameter } from "./tax-parameters.ts";

/** 青色申告特別控除の要件の回答（DeductionAnswers の回答の部分） */
export type DeductionRequirementAnswers = {
  doubleEntry: boolean;
  statementsAttached: boolean;
  filedOnTime: boolean;
  eTax: boolean;
  electronicBooks: boolean;
};

export type DeductionTier = "max" | "standard" | "basic";

export type BlueDeductionCap = {
  cap: number;
  tier: DeductionTier;
  /** 最上位の区分（max）に足りない要件の説明 */
  unmet: string[];
};

const TIER_KEY: Record<DeductionTier, TaxParameterKey> = {
  max: "BLUE_DEDUCTION_MAX",
  standard: "BLUE_DEDUCTION_STANDARD",
  basic: "BLUE_DEDUCTION_BASIC",
};

/**
 * 区分の要件が変わる日（令和9年分以後。令和8年法律第12号による租税特別措置法25条の2の改正）。
 * 上限額は税制の値（seed）で持ち、ここでは要件の組み合わせだけを切り替える。
 * 出典: https://www.nta.go.jp/taxes/shiraberu/shinkoku/kojin_jigyo/0026007-003_02.pdf
 */
const REQUIREMENTS_2027_FROM = "2027-01-01";

/**
 * 青色申告特別控除の上限額（research R9）。回答がなければ undefined（0 として計算しない）。
 * 正規の簿記・BS と PL の添付・期限内の申告（前の3つ）を前提に、
 * - 令和8年分まで: e-Tax か優良な電子帳簿が真なら max（65万）、前の3つだけなら standard（55万）
 * - 令和9年分から: e-Tax と優良な電子帳簿（またはデジタルシームレス保存）が真なら max（75万）、
 *   e-Tax だけなら standard（65万）。e-Tax がなければ電子帳簿があっても basic（10万）
 * それ以外は basic。上限額は date（年度末日など）時点の税制の値から決める
 */
export function blueDeductionCap(
  answers: DeductionRequirementAnswers | null | undefined,
  date: string,
  params: readonly TaxParameter[],
): BlueDeductionCap | undefined {
  if (answers === null || answers === undefined) return undefined;
  const unmet: string[] = [];
  if (!answers.doubleEntry) unmet.push("正規の簿記の原則による記帳");
  if (!answers.statementsAttached) unmet.push("貸借対照表と損益計算書の添付");
  if (!answers.filedOnTime) unmet.push("期限内の申告");
  const basic3 = unmet.length === 0;
  let tier: DeductionTier;
  if (date >= REQUIREMENTS_2027_FROM) {
    if (!answers.eTax) unmet.push("e-Tax での送信");
    if (!answers.electronicBooks) unmet.push("優良な電子帳簿の保存またはデジタルシームレス保存");
    tier = basic3 && answers.eTax ? (answers.electronicBooks ? "max" : "standard") : "basic";
  } else {
    const electronic = answers.eTax || answers.electronicBooks;
    if (!electronic) unmet.push("e-Tax での送信または優良な電子帳簿の保存");
    tier = basic3 ? (electronic ? "max" : "standard") : "basic";
  }
  const key = TIER_KEY[tier];
  const param = resolveTaxParameter(key, date, params);
  if (param === undefined) throw new Error(`税制の値がありません: ${key}（${date}）`);
  return { cap: param.value, tier, unmet };
}

/** 青色申告特別控除額 = min(上限額, max(0, 欄43))（INV-22） */
export function blueDeduction(cap: number, incomeBefore: number): number {
  return Math.min(cap, Math.max(0, incomeBefore));
}
