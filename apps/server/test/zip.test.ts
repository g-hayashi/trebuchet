import { crc32 } from "node:zlib";
import { describe, expect, it } from "vitest";
import { createZip } from "../src/lib/zip.ts";
import { readZip } from "./zip-reader.ts";

// 016: 書き出しの ZIP（依存を足さず node:zlib で作る）。中央ディレクトリを読む小さな読み手（zip-reader.ts）で、作った ZIP を読み戻す

const FLAG_UTF8 = 0x0800;

const utf8 = (text: string) => new TextEncoder().encode(text);

describe("createZip", () => {
  it("名前・中身・サイズ・CRC-32 を読み戻せる（deflate で圧縮する）", () => {
    const body = utf8("日付,金額\r\n2026-01-01,1000\r\n".repeat(100));
    const entries = readZip(
      createZip([
        { path: "a.csv", data: body },
        { path: "b.csv", data: utf8("x") },
      ]),
    );
    expect(entries.map((e) => e.name)).toEqual(["a.csv", "b.csv"]);
    const [a, b] = entries;
    expect(a?.data).toEqual(body);
    expect(a?.size).toBe(body.length);
    expect(a?.crc).toBe(crc32(body));
    expect(a?.method).toBe(8);
    expect(a?.compressedSize).toBeLessThan(body.length);
    expect(b?.data).toEqual(utf8("x"));
    expect(b?.crc).toBe(crc32(utf8("x")));
  });

  it("日本語のファイル名と、フォルダの区切り（/）。汎用フラグの bit 11（UTF-8）を立てる", () => {
    const entries = readZip(
      createZip([
        { path: "仕訳.csv", data: utf8("a") },
        { path: "帳票/仕訳帳.csv", data: utf8("b") },
      ]),
    );
    expect(entries.map((e) => e.name)).toEqual(["仕訳.csv", "帳票/仕訳帳.csv"]);
    for (const e of entries) expect(e.flags & FLAG_UTF8).toBe(FLAG_UTF8);
  });

  it("空のファイル（0 バイト）は無圧縮（stored）で、CRC・サイズとも 0", () => {
    const [entry] = readZip(createZip([{ path: "空.csv", data: new Uint8Array() }]));
    expect(entry?.method).toBe(0);
    expect(entry?.size).toBe(0);
    expect(entry?.compressedSize).toBe(0);
    expect(entry?.crc).toBe(0);
    expect(entry?.data.length).toBe(0);
  });

  it("ファイルが 0 個でも、終端レコードだけの正しい ZIP になる", () => {
    expect(readZip(createZip([]))).toEqual([]);
    expect(createZip([]).byteLength).toBe(22);
  });

  it("更新日時は引数（既定は固定）で、DOS 形式の日付・時刻（UTC）で書く", () => {
    const at = new Date(Date.UTC(2026, 10, 29, 13, 45, 58));
    const [entry] = readZip(createZip([{ path: "a", data: utf8("a") }], { modifiedAt: at }));
    expect(entry?.date).toBe(((2026 - 1980) << 9) | (11 << 5) | 29);
    expect(entry?.time).toBe((13 << 11) | (45 << 5) | (58 >> 1));
    // 既定は呼ぶたびに同じ（内容が同じなら同じバイト列）
    const files = [{ path: "a", data: utf8("a") }];
    expect(createZip(files)).toEqual(createZip(files));
  });

  it("入力の配列・データを書き換えない", () => {
    const data = utf8("abc");
    const files = [{ path: "a", data }];
    createZip(files);
    expect(files).toEqual([{ path: "a", data: utf8("abc") }]);
  });

  it("名前が重複する・空・長すぎる（65535 バイト超）と RangeError", () => {
    expect(() =>
      createZip([
        { path: "a", data: new Uint8Array() },
        { path: "a", data: new Uint8Array() },
      ]),
    ).toThrow(RangeError);
    expect(() => createZip([{ path: "", data: new Uint8Array() }])).toThrow(RangeError);
    expect(() => createZip([{ path: "あ".repeat(30_000), data: new Uint8Array() }])).toThrow(
      RangeError,
    );
  });
});
