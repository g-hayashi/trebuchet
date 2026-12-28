import {
  type ComponentProps,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type TouchEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type WheelEvent,
} from "react";
import { createPortal } from "react-dom";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** 候補の一覧の最大の高さ（px。`max-h-60`）と、入力欄・画面の端とのすき間 */
const LIST_MAX_HEIGHT = 240;
const LIST_GAP = 4;
const VIEWPORT_MARGIN = 8;

/**
 * 候補の一覧の置き場所（fixed）。入力欄の真下に、同じ幅で出す。下に入りきらず、上のほうが広いときだけ上に出す
 * （親のスクロール領域・overflow に切られないよう、一覧は body に出している）
 */
function placeList(anchor: HTMLElement, list: HTMLElement | null): CSSProperties {
  const rect = anchor.getBoundingClientRect();
  const below = window.innerHeight - rect.bottom - LIST_GAP - VIEWPORT_MARGIN;
  const above = rect.top - LIST_GAP - VIEWPORT_MARGIN;
  // scrollHeight は max-height で切る前の高さ（切った後の高さで測ると、狭い側に置いたまま上に出せなくなる）
  const wanted = Math.min(list?.scrollHeight ?? 0, LIST_MAX_HEIGHT);
  const up = wanted > below && above > below;
  const room = Math.max(up ? above : below, 0);
  return {
    position: "fixed",
    left: rect.left,
    width: rect.width,
    maxHeight: Math.min(LIST_MAX_HEIGHT, room),
    ...(up
      ? { bottom: window.innerHeight - rect.top + LIST_GAP }
      : { top: rect.bottom + LIST_GAP }),
  };
}

type ComboboxProps<T> = {
  options: readonly T[];
  /** 選んでいる値（未選択は null） */
  value: T | null;
  onChange: (value: T | null) => void;
  /** Enter・クリックで確定したとき。次の欄へフォーカスを移すのは呼ぶ側（ref で `focus()`） */
  onCommit?: ((value: T) => void) | undefined;
  /** 絞り込み。入力が空のときは呼ばず、すべての候補を出す */
  match: (option: T, query: string) => boolean;
  getKey: (option: T) => string;
  /** 入力欄と候補に出す文字列（「1010 現金」など） */
  getLabel: (option: T) => string;
  /** 0 件のときの表示 */
  emptyMessage: string;
} & Omit<
  ComponentProps<"input">,
  "value" | "onChange" | "role" | "type" | "children" | "defaultValue"
>;

/** WAI-ARIA の combobox（input + listbox）。↑↓ で選び、Enter で確定、Esc で閉じる */
export function Combobox<T>({
  options,
  value,
  onChange,
  onCommit,
  match,
  getKey,
  getLabel,
  emptyMessage,
  className,
  onBlur,
  onKeyDown,
  onClick,
  ...inputProps
}: ComboboxProps<T>) {
  const baseId = useId();
  const listId = `${baseId}-list`;
  const optionId = (index: number) => `${baseId}-opt-${index}`;

  const labelOf = (v: T | null) => (v === null ? "" : getLabel(v));
  const [text, setText] = useState(() => labelOf(value));
  // 入力して絞り込んでいる間だけ true。確定したあとに開き直したときは全候補を出す
  const [typing, setTyping] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  // 確定の直後に次の欄へ移すと、再描画の前に blur が走る。blur では最新の値をここから読む
  const latestValue = useRef(value);
  latestValue.current = value;
  const latestLabel = useRef(getLabel);
  latestLabel.current = getLabel;

  // 外から値が変わったら（フォームのリセットなど）入力欄の表示を合わせる
  useEffect(() => {
    setText(value === null ? "" : latestLabel.current(value));
    setTyping(false);
  }, [value]);

  const visible = useMemo(
    () => (typing && text !== "" ? options.filter((option) => match(option, text)) : options),
    [options, typing, text, match],
  );
  const activeIndex = Math.min(active, visible.length - 1);

  // 一覧は body に出す（Table の overflow-x-auto などの親に切られない）。置き場所は入力欄の位置から決める
  const anchorRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [listStyle, setListStyle] = useState<CSSProperties>();
  const reposition = useCallback((event?: Event) => {
    // 一覧の中のスクロールでは動かさない
    if (event?.target instanceof Node && listRef.current?.contains(event.target)) return;
    if (anchorRef.current) setListStyle(placeList(anchorRef.current, listRef.current));
  }, []);
  // 開いている間と、候補の数が変わったとき（高さが変わる）に置き直す。スクロール（親のスクロールも拾う）とリサイズに追従する
  // biome-ignore lint/correctness/useExhaustiveDependencies: visible.length は置き直しの契機（高さが変わる）
  useLayoutEffect(() => {
    if (!open) return;
    reposition();
    window.addEventListener("scroll", reposition, true);
    window.addEventListener("resize", reposition);
    return () => {
      window.removeEventListener("scroll", reposition, true);
      window.removeEventListener("resize", reposition);
    };
  }, [open, visible.length, reposition]);

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    document.getElementById(`${baseId}-opt-${activeIndex}`)?.scrollIntoView?.({ block: "nearest" });
  }, [open, activeIndex, baseId]);

  // 日本語入力の変換中か。変換中に候補をクリックすると、そのあとに確定した文字が入力として届く
  // （Chrome は確定の通知の前、Safari は後に insertFromComposition で）。その入力だけは捨てて、選んだ候補の表示を保つ
  const composing = useRef(false);
  const afterCompose = useRef(false);

  function commit(option: T) {
    if (composing.current) afterCompose.current = true;
    latestValue.current = option;
    onChange(option);
    setText(getLabel(option));
    setTyping(false);
    setOpen(false);
    onCommit?.(option);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    onKeyDown?.(event);
    if (event.defaultPrevented) return;
    // 変換中の Enter・矢印は IME のもの（Safari は確定の Enter で isComposing が false のことがあり、keyCode 229 で見分ける）
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    afterCompose.current = false;
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        if (!open) {
          setOpen(true);
          setActive(0);
        } else {
          setActive(Math.min(activeIndex + 1, visible.length - 1));
        }
        break;
      case "ArrowUp":
        event.preventDefault();
        if (!open) {
          setOpen(true);
          setActive(0);
        } else {
          setActive(Math.max(activeIndex - 1, 0));
        }
        break;
      case "Enter": {
        // 候補を開いているあいだの Enter は、フォームの送信にしない
        if (!open) break;
        event.preventDefault();
        const option = visible[activeIndex];
        if (option !== undefined) commit(option);
        break;
      }
      case "Escape":
        if (open) {
          // 外側のダイアログ・Sheet まで閉じない
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
        }
        break;
    }
  }

  // 一覧の共通の属性。modal の Dialog・Sheet（Radix）は body を pointer-events: none にして中だけ有効にするので、
  // 外に出した一覧は自分で有効にする。また、modal は外側のホイール・タッチのスクロールを止めるので、
  // 一覧の中の操作は外へ伝えない（一覧のスクロールができるように）。クリックで入力欄からフォーカスを奪わない（blur で閉じてしまう）
  const listProps = {
    id: listId,
    ref: listRef,
    style: { ...listStyle, pointerEvents: "auto" } satisfies CSSProperties,
    onMouseDown: (event: MouseEvent) => event.preventDefault(),
    onWheel: (event: WheelEvent) => event.stopPropagation(),
    onTouchMove: (event: TouchEvent) => event.stopPropagation(),
  };

  return (
    <div ref={anchorRef} className="relative">
      <Input
        {...inputProps}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && activeIndex >= 0 ? optionId(activeIndex) : undefined}
        autoComplete="off"
        className={className}
        value={text}
        onCompositionStart={() => {
          composing.current = true;
          // 次の変換が始まったら、前の確定の入力はもう来ない（確定で次の欄へ移っても、blur では消さない）
          afterCompose.current = false;
        }}
        onCompositionEnd={() => {
          composing.current = false;
        }}
        onChange={(event) => {
          if (afterCompose.current) {
            const { inputType } = event.nativeEvent as InputEvent;
            // 候補を選んだあとに届いた、前の変換の確定の入力だけを捨てる。貼り付けなどほかの編集は受け付ける
            if (composing.current || inputType === "insertCompositionText") return;
            afterCompose.current = false;
            if (inputType === "insertFromComposition") return;
          }
          setText(event.target.value);
          setTyping(true);
          setOpen(true);
          setActive(0);
          if (event.target.value === "" && latestValue.current !== null) {
            latestValue.current = null;
            onChange(null);
          }
        }}
        onClick={(event) => {
          onClick?.(event);
          setOpen(true);
        }}
        onKeyDown={handleKeyDown}
        onBlur={(event) => {
          onBlur?.(event);
          setOpen(false);
          setTyping(false);
          const current = latestValue.current;
          setText(current === null ? "" : latestLabel.current(current));
        }}
      />
      {open &&
        createPortal(
          visible.length > 0 ? (
            <div
              {...listProps}
              role="listbox"
              className="fixed z-[60] overflow-y-auto rounded-md border bg-popover p-1 text-sm shadow-md"
            >
              {visible.map((option, index) => (
                // 候補はフォーカスを受けない（フォーカスは入力欄のまま aria-activedescendant で示す）。
                // キーボードの操作は入力欄の onKeyDown が受ける
                // biome-ignore lint/a11y/useFocusableInteractive: combobox の候補は aria-activedescendant で選ぶ
                // biome-ignore lint/a11y/useKeyWithClickEvents: キーボードの操作は入力欄が受ける
                <div
                  key={getKey(option)}
                  id={optionId(index)}
                  role="option"
                  aria-selected={index === activeIndex}
                  onMouseMove={() => setActive(index)}
                  onClick={() => commit(option)}
                  className={cn(
                    "cursor-pointer rounded-sm px-2 py-1.5",
                    index === activeIndex && "bg-accent text-accent-foreground",
                  )}
                >
                  {getLabel(option)}
                </div>
              ))}
            </div>
          ) : (
            <div
              {...listProps}
              className="fixed z-[60] rounded-md border bg-popover px-2 py-1.5 text-sm text-muted-foreground shadow-md"
            >
              {emptyMessage}
            </div>
          ),
          document.body,
        )}
    </div>
  );
}
