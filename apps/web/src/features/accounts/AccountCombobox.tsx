import { type ComponentProps, useMemo } from "react";
import { Combobox } from "@/components/ui/combobox";
import { matchesAccount } from "@/lib/account-search";
import type { Account } from "./api";

type ComboboxProps = ComponentProps<typeof Combobox<Account>>;

/**
 * 科目を検索して選ぶ入力欄（011 R5、D3）。表示は「コード 名前」、絞り込みは読み・コード・名前の部分一致。
 * 値は科目の ID（未選択は空文字）。使用停止の科目は候補に出さない。ただし `keep` の ID（いま選ばれている
 * 科目など）は、表示にも候補にも残す。`id`・`aria-*`・`disabled` などは入力欄へそのまま渡す
 */
export function AccountCombobox({
  accounts,
  value,
  onChange,
  keep,
  ...inputProps
}: {
  accounts: readonly Account[];
  value: string;
  onChange: (accountId: string) => void;
  keep?: ReadonlySet<string> | undefined;
} & Omit<
  ComboboxProps,
  "options" | "value" | "onChange" | "match" | "getKey" | "getLabel" | "emptyMessage"
>) {
  // keep は呼び出し側で安定させる（描画のたびに新しい Set を渡すと、この計算が毎回走る）
  const options = useMemo(
    () => accounts.filter((a) => a.isActive || keep?.has(a.id)),
    [accounts, keep],
  );
  const selected = useMemo(() => accounts.find((a) => a.id === value) ?? null, [accounts, value]);
  return (
    <Combobox
      {...inputProps}
      options={options}
      value={selected}
      onChange={(account) => onChange(account?.id ?? "")}
      match={matchesAccount}
      getKey={(a) => a.id}
      getLabel={(a) => `${a.code} ${a.name}`}
      emptyMessage="該当する科目がありません"
    />
  );
}
