import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { AccountCombobox } from "@/features/accounts/AccountCombobox";
import { account, assetAccount } from "../fixtures";

// G1: 科目を検索して選ぶ部品。「コード 名前」で表示し、読み・コード・名前で絞り込む

const cash = assetAccount(1010, "現金");
const bank = assetAccount(1020, "普通預金");
const supplies = account(6010, "消耗品費", {
  category: "expense",
  normalSide: "debit",
  reportSection: "PL_EXPENSE",
});
const closed = assetAccount(1999, "旧口座", { isActive: false });
const ACCOUNTS = [cash, bank, supplies, closed];

function Harness({
  initial = "",
  keep,
  onChange,
}: {
  initial?: string;
  keep?: ReadonlySet<string>;
  onChange?: (id: string) => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <AccountCombobox
      aria-label="科目"
      accounts={ACCOUNTS}
      value={value}
      keep={keep}
      onChange={(id) => {
        setValue(id);
        onChange?.(id);
      }}
    />
  );
}

describe("AccountCombobox のローマ字の検索", () => {
  it("初期の科目は、入力欄に読みのローマ字を打つと候補に出る", async () => {
    const meeting = account(5260, "会議費", {
      category: "expense",
      normalSide: "debit",
      reportSection: "PL_EXPENSE",
      isSystem: true,
    });
    render(
      <AccountCombobox aria-label="科目" accounts={[cash, meeting]} value="" onChange={() => {}} />,
    );
    const input = screen.getByRole("combobox", { name: "科目" });
    await userEvent.type(input, "kaigi");
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["5260 会議費"]);
  });
});

describe("AccountCombobox", () => {
  it("選んでいる科目を「コード 名前」で示す", () => {
    render(<Harness initial={bank.id} />);
    expect(screen.getByRole("combobox", { name: "科目" })).toHaveValue("1020 普通預金");
  });

  it("名前の一部で絞り込み、選ぶと ID を返す。使用停止の科目は候補に出さない", async () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const input = screen.getByRole("combobox", { name: "科目" });
    await userEvent.click(input);
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "1010 現金",
      "1020 普通預金",
      "6010 消耗品費",
    ]);
    await userEvent.type(input, "消耗");
    expect(screen.getAllByRole("option")).toHaveLength(1);
    await userEvent.click(screen.getByRole("option", { name: "6010 消耗品費" }));
    expect(onChange).toHaveBeenLastCalledWith(supplies.id);
    expect(input).toHaveValue("6010 消耗品費");
  });

  it("コードでも絞り込める", async () => {
    render(<Harness />);
    await userEvent.type(screen.getByRole("combobox", { name: "科目" }), "1020");
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["1020 普通預金"]);
  });

  it("入力を空にすると未選択（空の ID）になる", async () => {
    const onChange = vi.fn();
    render(<Harness initial={cash.id} onChange={onChange} />);
    await userEvent.clear(screen.getByRole("combobox", { name: "科目" }));
    expect(onChange).toHaveBeenLastCalledWith("");
  });

  it("選ばれている使用停止の科目は、そのまま表示し、候補にも残す（keep）", async () => {
    render(<Harness initial={closed.id} keep={new Set([closed.id])} />);
    const input = screen.getByRole("combobox", { name: "科目" });
    expect(input).toHaveValue("1999 旧口座");
    await userEvent.click(input);
    expect(screen.getByRole("option", { name: "1999 旧口座" })).toBeInTheDocument();
  });

  it("該当がなければ知らせる", async () => {
    render(<Harness />);
    await userEvent.type(screen.getByRole("combobox", { name: "科目" }), "存在しない");
    expect(screen.getByText("該当する科目がありません")).toBeInTheDocument();
  });

  describe("入力を空にしたまま欄を離れたとき", () => {
    /** 空（未選択）を受け付けない親（明細の確認の相手の科目と同じ）。値は元の科目のまま */
    function RequiredHarness() {
      const [value, setValue] = useState(cash.id);
      return (
        <>
          <AccountCombobox
            aria-label="科目"
            accounts={ACCOUNTS}
            value={value}
            onChange={(id) => {
              if (id !== "") setValue(id);
            }}
          />
          <button type="button">次の欄</button>
        </>
      );
    }

    it("空を受け付けない親では、離れると選ばれている科目の表示に戻る", async () => {
      render(<RequiredHarness />);
      const input = screen.getByRole("combobox", { name: "科目" });
      await userEvent.clear(input);
      expect(input).toHaveValue("");
      await userEvent.click(screen.getByRole("button", { name: "次の欄" }));
      expect(input).toHaveValue("1010 現金");
    });

    it("空を受け付ける親では、空のまま（未選択）にする", async () => {
      render(
        <>
          <Harness initial={cash.id} />
          <button type="button">次の欄</button>
        </>,
      );
      const input = screen.getByRole("combobox", { name: "科目" });
      await userEvent.clear(input);
      await userEvent.click(screen.getByRole("button", { name: "次の欄" }));
      expect(input).toHaveValue("");
    });
  });
});
