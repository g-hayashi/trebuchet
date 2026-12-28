import { ACCOUNT_READINGS } from "@trebuchet/schema";
import { normalizeForSearch as normalize } from "./format";
import { canonicalRomaji, toRomaji } from "./romaji";

type SearchableAccount = { code: string; name: string; isSystem: boolean };

/** 初期科目の読みのローマ字（綴りはそろえた形） */
const READING_ROMAJI: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(ACCOUNT_READINGS).map(([code, reading]) => [
    code,
    canonicalRomaji(toRomaji(reading)),
  ]),
);

/** 英字だけの検索（ローマ字として読みと比べる） */
const ROMAJI_QUERY = /^[a-z'\s-]+$/;

/** 名前・コードと、初期科目だけ読み（ひらがな・ローマ字）の部分一致で探す（011 R5、D3）。 */
export function matchesAccount(account: SearchableAccount, query: string): boolean {
  const needle = normalize(query);
  // 記号だけの入力はそろえると空になる（空はどの読みにも含まれる）ので、ローマ字としては比べない
  const romaji = ROMAJI_QUERY.test(needle) ? canonicalRomaji(needle) : "";
  if (account.isSystem && romaji !== "" && (READING_ROMAJI[account.code] ?? "").includes(romaji)) {
    return true;
  }
  return [
    account.name,
    account.code,
    ...(account.isSystem ? [ACCOUNT_READINGS[account.code] ?? ""] : []),
  ].some((value) => normalize(value).includes(needle));
}

export function filterAccounts<T extends SearchableAccount>(
  accounts: readonly T[],
  query: string,
): T[] {
  return accounts.filter((account) => matchesAccount(account, query));
}
