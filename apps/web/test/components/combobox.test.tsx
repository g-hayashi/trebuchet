import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Combobox } from "@/components/ui/combobox";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

afterEach(() => {
  vi.restoreAllMocks();
});

type Account = { id: string; code: string; name: string };
const accounts: Account[] = [
  { id: "a1", code: "1010", name: "現金" },
  { id: "a2", code: "1020", name: "普通預金" },
  { id: "a3", code: "5210", name: "旅費交通費" },
];
const match = (o: Account, q: string) => o.code.startsWith(q) || o.name.includes(q);

function Host({ onCommit = () => {} }: { onCommit?: (o: Account) => void }) {
  const [value, setValue] = useState<Account | null>(null);
  const next = useRef<HTMLInputElement>(null);
  return (
    <>
      <label htmlFor="debit">借方</label>
      <Combobox
        id="debit"
        options={accounts}
        value={value}
        onChange={setValue}
        match={match}
        getKey={(o) => o.id}
        getLabel={(o) => `${o.code} ${o.name}`}
        onCommit={(o) => {
          onCommit(o);
          next.current?.focus();
        }}
        emptyMessage="該当する科目がありません"
      />
      <label htmlFor="credit">貸方</label>
      <input id="credit" ref={next} />
    </>
  );
}

describe("Combobox", () => {
  it("combobox と listbox の ARIA を持つ", async () => {
    const user = userEvent.setup();
    render(<Host />);
    const input = screen.getByRole("combobox", { name: "借方" });
    expect(input).toHaveAttribute("aria-expanded", "false");
    await user.click(input);
    expect(input).toHaveAttribute("aria-expanded", "true");
    const listbox = screen.getByRole("listbox");
    expect(input).toHaveAttribute("aria-controls", listbox.id);
    expect(screen.getAllByRole("option")).toHaveLength(3);
  });

  it("↑↓ で選び Enter で確定し、次の欄にフォーカスが移る（キーボードだけ）", async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    render(<Host onCommit={onCommit} />);
    await user.tab();
    const input = screen.getByRole("combobox", { name: "借方" });
    expect(input).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    const options = screen.getAllByRole("option");
    // 開いた直後は先頭を選ぶ。↓ でさらに次へ
    expect(input).toHaveAttribute("aria-activedescendant", options[0]?.id);
    await user.keyboard("{ArrowDown}");
    expect(input).toHaveAttribute("aria-activedescendant", options[1]?.id);
    expect(options[1]).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{ArrowUp}{ArrowUp}");
    expect(input).toHaveAttribute("aria-activedescendant", options[0]?.id);
    await user.keyboard("{ArrowDown}");
    await user.keyboard("{Enter}");
    expect(onCommit).toHaveBeenCalledWith(accounts[1]);
    expect(screen.getByLabelText("貸方")).toHaveFocus();
    expect(input).toHaveValue("1020 普通預金");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("入力で絞り込む（呼ぶ側の match）。先頭の候補が選ばれ、Enter で確定する", async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    render(<Host onCommit={onCommit} />);
    await user.type(screen.getByRole("combobox", { name: "借方" }), "旅費");
    expect(screen.getAllByRole("option")).toHaveLength(1);
    await user.keyboard("{Enter}");
    expect(onCommit).toHaveBeenCalledWith(accounts[2]);
    expect(screen.getByLabelText("貸方")).toHaveFocus();
  });

  it("0 件のときは emptyMessage を出し、Enter は何も確定しない", async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    render(<Host onCommit={onCommit} />);
    const input = screen.getByRole("combobox", { name: "借方" });
    await user.type(input, "存在しない");
    expect(screen.queryByRole("option")).not.toBeInTheDocument();
    expect(screen.getByText("該当する科目がありません")).toBeInTheDocument();
    expect(input).not.toHaveAttribute("aria-activedescendant");
    await user.keyboard("{Enter}");
    expect(onCommit).not.toHaveBeenCalled();
    expect(input).toHaveFocus();
  });

  it("Esc で候補を閉じる。クリックでも選べる", async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    render(<Host onCommit={onCommit} />);
    const input = screen.getByRole("combobox", { name: "借方" });
    await user.click(input);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    await user.keyboard("{ArrowDown}");
    await user.click(screen.getByRole("option", { name: "1010 現金" }));
    expect(onCommit).toHaveBeenCalledWith(accounts[0]);
    expect(input).toHaveValue("1010 現金");
  });
});

describe("Combobox の日本語入力（変換中）", () => {
  /** 確定してもフォーカスを動かさない（仕訳の入力欄と同じ） */
  function StayHost({ onCommit = () => {} }: { onCommit?: (o: Account) => void }) {
    const [value, setValue] = useState<Account | null>(null);
    return (
      <>
        <label htmlFor="debit">借方</label>
        <Combobox
          id="debit"
          options={accounts}
          value={value}
          onChange={setValue}
          match={match}
          getKey={(o) => o.id}
          getLabel={(o) => `${o.code} ${o.name}`}
          onCommit={onCommit}
          emptyMessage="該当する科目がありません"
        />
      </>
    );
  }
  /** 「旅費」を変換中（未確定）にする */
  const startComposing = () => {
    const input = screen.getByRole("combobox", { name: "借方" });
    fireEvent.click(input);
    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: "旅費" } });
    return input;
  };
  /**
   * 変換の確定で入る文字。Chrome は変換中に insertCompositionText、Safari は確定の通知の後に
   * insertFromComposition で届く（Input Events）
   */
  const composedInput = (
    input: HTMLElement,
    value: string,
    inputType: "insertCompositionText" | "insertFromComposition",
  ) => fireEvent.input(input, { target: { value }, inputType });

  it("変換中に候補をクリックし、そのあと確定の入力が来ても、選んだ候補の表示のまま（Chrome の順）", () => {
    const onCommit = vi.fn();
    render(<StayHost onCommit={onCommit} />);
    const input = startComposing();
    fireEvent.click(screen.getByRole("option", { name: "5210 旅費交通費" }));
    // 確定した「旅費」がカーソルの位置に入る
    composedInput(input, "5210 旅費交通費旅費", "insertCompositionText");
    fireEvent.compositionEnd(input);
    expect(onCommit).toHaveBeenCalledWith(accounts[2]);
    expect(input).toHaveValue("5210 旅費交通費");
    expect(screen.queryByText("該当する科目がありません")).not.toBeInTheDocument();
  });

  it("確定の通知が入力より先に来ても（Safari の順）、選んだ候補の表示のまま", () => {
    render(<StayHost />);
    const input = startComposing();
    fireEvent.click(screen.getByRole("option", { name: "5210 旅費交通費" }));
    fireEvent.compositionEnd(input);
    composedInput(input, "5210 旅費交通費旅費", "insertFromComposition");
    expect(input).toHaveValue("5210 旅費交通費");
    expect(screen.queryByText("該当する科目がありません")).not.toBeInTheDocument();
    // そのあとの普通の入力は今までどおり絞り込む
    fireEvent.change(input, { target: { value: "現" } });
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["1010 現金"]);
  });

  it.each([
    ["Chrome の順（確定の入力 → 確定の通知）", "input-first"],
    ["Safari の順（確定の通知 → 確定の入力）", "end-first"],
  ] as const)("確定で次の欄へ移る入力欄でも、変換中に選んだ候補の表示のまま（%s）", (_, order) => {
    const onCommit = vi.fn();
    render(<Host onCommit={onCommit} />);
    const input = screen.getByRole("combobox", { name: "借方" });
    input.focus();
    fireEvent.click(input);
    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: "旅費" } });
    fireEvent.click(screen.getByRole("option", { name: "5210 旅費交通費" }));
    const next = screen.getByLabelText("貸方");
    expect(next).toHaveFocus();
    // フォーカスが移ったあとに、確定した「旅費」が元の入力欄に届く
    if (order === "input-first") {
      composedInput(input, "5210 旅費交通費旅費", "insertCompositionText");
      fireEvent.compositionEnd(input);
    } else {
      fireEvent.compositionEnd(input);
      composedInput(input, "5210 旅費交通費旅費", "insertFromComposition");
    }
    expect(onCommit).toHaveBeenCalledWith(accounts[2]);
    expect(input).toHaveValue("5210 旅費交通費");
    expect(next).toHaveFocus();
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(screen.queryByText("該当する科目がありません")).not.toBeInTheDocument();
  });

  it("候補を選んだあとに確定の入力が届かなくても、次の変換の入力は捨てない", () => {
    render(<StayHost />);
    const input = startComposing();
    fireEvent.click(screen.getByRole("option", { name: "5210 旅費交通費" }));
    // 確定の入力が来ないまま、利用者が入力し直す
    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: "現" } });
    fireEvent.compositionEnd(input);
    expect(input).toHaveValue("現");
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["1010 現金"]);
  });

  it("候補を選んだあとに確定の入力が届かなくても、そのあとの貼り付けは捨てずに絞り込む", () => {
    render(<StayHost />);
    const input = startComposing();
    fireEvent.click(screen.getByRole("option", { name: "5210 旅費交通費" }));
    fireEvent.compositionEnd(input);
    // keydown・compositionstart を伴わない編集（コンテキストメニューからの貼り付け）
    fireEvent.input(input, { target: { value: "現" }, inputType: "insertFromPaste" });
    expect(input).toHaveValue("現");
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["1010 現金"]);
  });

  it("変換を確定する Enter では候補を確定しない。確定のあとの Enter で確定する", () => {
    const onCommit = vi.fn();
    render(<StayHost onCommit={onCommit} />);
    const input = startComposing();
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    // Safari は確定の Enter で isComposing が false のことがあり、keyCode 229 で見分ける
    fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.compositionEnd(input);
    expect(input).toHaveValue("旅費");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onCommit).toHaveBeenCalledWith(accounts[2]);
    expect(input).toHaveValue("5210 旅費交通費");
  });
});

describe("Combobox の候補の一覧は body への portal（親のスクロール領域・overflow で切れない）", () => {
  const rectOf = (over: Partial<DOMRect>): DOMRect =>
    ({
      left: 40,
      top: 100,
      right: 240,
      bottom: 136,
      width: 200,
      height: 36,
      x: 40,
      y: 100,
      ...over,
      toJSON() {},
    }) as DOMRect;

  it("overflow を持つ親の中でも、一覧は body の直下に出る（親の子孫ではない）", async () => {
    const user = userEvent.setup();
    render(
      <div data-testid="scroll" style={{ overflow: "auto" }}>
        <Host />
      </div>,
    );
    await user.click(screen.getByRole("combobox", { name: "借方" }));
    const listbox = screen.getByRole("listbox");
    expect(listbox.parentElement).toBe(document.body);
    expect(screen.getByTestId("scroll")).not.toContainElement(listbox);
    expect(listbox.style.position).toBe("fixed");
  });

  it("入力欄の getBoundingClientRect の真下に、同じ幅で fixed に置く", async () => {
    const user = userEvent.setup();
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => rectOf({}));
    render(<Host />);
    await user.click(screen.getByRole("combobox", { name: "借方" }));
    const listbox = screen.getByRole("listbox");
    expect(listbox.style.left).toBe("40px");
    expect(listbox.style.width).toBe("200px");
    // 入力欄の下端 136 + すき間
    expect(Number.parseFloat(listbox.style.top)).toBeGreaterThanOrEqual(136);
    expect(listbox.style.bottom).toBe("");
    vi.restoreAllMocks();
  });

  it("下に入らず上に余裕があれば、入力欄の上に出す", async () => {
    const user = userEvent.setup();
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() =>
      rectOf({ top: 330, bottom: 366 }),
    );
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(120);
    render(<Host />);
    await user.click(screen.getByRole("combobox", { name: "借方" }));
    const listbox = screen.getByRole("listbox");
    expect(listbox.style.top).toBe("");
    // 画面の下端から入力欄の上端までの距離（400 - 330）+ すき間
    expect(Number.parseFloat(listbox.style.bottom)).toBeGreaterThanOrEqual(70);
    vi.restoreAllMocks();
  });

  it("スクロールとリサイズに追従する", async () => {
    const user = userEvent.setup();
    let top = 100;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() =>
      rectOf({ top, bottom: top + 36 }),
    );
    render(<Host />);
    await user.click(screen.getByRole("combobox", { name: "借方" }));
    const listbox = screen.getByRole("listbox");
    const before = Number.parseFloat(listbox.style.top);
    top = 60;
    act(() => {
      window.dispatchEvent(new Event("scroll"));
    });
    expect(Number.parseFloat(listbox.style.top)).toBe(before - 40);
    top = 20;
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(Number.parseFloat(listbox.style.top)).toBe(before - 80);
    vi.restoreAllMocks();
  });

  it("portal の中の操作でも、選択・Esc・外側のクリックで閉じるが今までどおり動く", async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    render(<Host onCommit={onCommit} />);
    const input = screen.getByRole("combobox", { name: "借方" });
    await user.click(input);
    // 一覧の余白（portal の中）を押しても閉じない
    const listbox = screen.getByRole("listbox");
    await user.pointer({ keys: "[MouseLeft>]", target: listbox });
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    expect(input).toHaveFocus();
    await user.pointer({ keys: "[/MouseLeft]", target: listbox });
    // 外側のクリックで閉じる
    await user.click(document.body);
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    // Esc で閉じる
    await user.click(input);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    // 選択
    await user.keyboard("{ArrowDown}");
    await user.click(screen.getByRole("option", { name: "1020 普通預金" }));
    expect(onCommit).toHaveBeenCalledWith(accounts[1]);
    expect(input).toHaveValue("1020 普通預金");
  });

  it("aria-controls は portal の一覧を指し、aria-activedescendant は一覧の候補を指す", async () => {
    const user = userEvent.setup();
    render(<Host />);
    const input = screen.getByRole("combobox", { name: "借方" });
    await user.click(input);
    await user.keyboard("{ArrowDown}");
    const listbox = screen.getByRole("listbox");
    expect(input).toHaveAttribute("aria-controls", listbox.id);
    const active = document.getElementById(input.getAttribute("aria-activedescendant") ?? "");
    expect(active).not.toBeNull();
    expect(listbox).toContainElement(active);
  });

  it("モーダルの Dialog の中でも、一覧は操作でき（pointer-events）、選んでも Dialog は閉じない", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogTitle>科目を選ぶ</DialogTitle>
          <DialogDescription>説明</DialogDescription>
          <Host />
        </DialogContent>
      </Dialog>,
    );
    const input = screen.getByRole("combobox", { name: "借方" });
    await user.click(input);
    const listbox = screen.getByRole("listbox");
    // Dialog（modal）は body を pointer-events: none にする。一覧は外にあるので自分で有効にする
    expect(listbox.style.pointerEvents).toBe("auto");
    await user.click(screen.getByRole("option", { name: "1010 現金" }));
    expect(input).toHaveValue("1010 現金");
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
