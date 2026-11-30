import { within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import type { Account } from "@/features/accounts/api";

// 科目の検索入力（AccountCombobox。G1）を操作するテストの共通部品

/** 入力欄に表示される「コード 名前」 */
export const accountLabel = (account: Pick<Account, "code" | "name">) =>
  `${account.code} ${account.name}`;

/** 入力欄を開き、名前が一致する候補を選ぶ（候補は 1 つの入力欄しか開かない） */
export async function pickAccount(u: UserEvent, input: HTMLElement, name: string) {
  await u.click(input);
  const root = input.parentElement as HTMLElement;
  const options = within(root).getAllByRole("option");
  const option = options.find((o) => o.textContent?.endsWith(` ${name}`));
  if (!option) throw new Error(`科目の候補に「${name}」がありません`);
  await u.click(option);
}
