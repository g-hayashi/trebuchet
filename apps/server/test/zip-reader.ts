import { inflateRawSync } from "node:zlib";
import { expect } from "vitest";

/** ZIP の 1 ファイル（中央ディレクトリの値と、展開した中身） */
export type ZipEntry = {
  name: string;
  flags: number;
  method: number;
  crc: number;
  compressedSize: number;
  size: number;
  time: number;
  date: number;
  data: Uint8Array;
};

/**
 * 016 のテストが使う ZIP の読み手（コメントなしの終端レコードと、ZIP64 でない ZIP だけ）。
 * 中央ディレクトリを読み、ローカルヘッダの値との食い違いも確かめて、中身を展開して返す
 */
export function readZip(zip: Uint8Array): ZipEntry[] {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const eocd = zip.byteLength - 22;
  expect(view.getUint32(eocd, true)).toBe(0x06054b50);
  const count = view.getUint16(eocd + 10, true);
  expect(view.getUint16(eocd + 8, true)).toBe(count);
  const cdSize = view.getUint32(eocd + 12, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  expect(cdOffset + cdSize).toBe(eocd);
  expect(view.getUint16(eocd + 20, true)).toBe(0);

  const decoder = new TextDecoder("utf-8", { fatal: true });
  const entries: ZipEntry[] = [];
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    expect(view.getUint32(p, true)).toBe(0x02014b50);
    const flags = view.getUint16(p + 8, true);
    const method = view.getUint16(p + 10, true);
    const time = view.getUint16(p + 12, true);
    const date = view.getUint16(p + 14, true);
    const crc = view.getUint32(p + 16, true);
    const compressedSize = view.getUint32(p + 20, true);
    const size = view.getUint32(p + 24, true);
    const nameLength = view.getUint16(p + 28, true);
    const extraLength = view.getUint16(p + 30, true);
    const commentLength = view.getUint16(p + 32, true);
    const localOffset = view.getUint32(p + 42, true);
    const name = decoder.decode(zip.subarray(p + 46, p + 46 + nameLength));
    p += 46 + nameLength + extraLength + commentLength;

    // ローカルヘッダ
    expect(view.getUint32(localOffset, true)).toBe(0x04034b50);
    expect(view.getUint16(localOffset + 6, true)).toBe(flags);
    expect(view.getUint16(localOffset + 8, true)).toBe(method);
    expect(view.getUint32(localOffset + 14, true)).toBe(crc);
    expect(view.getUint32(localOffset + 18, true)).toBe(compressedSize);
    expect(view.getUint32(localOffset + 22, true)).toBe(size);
    const localNameLength = view.getUint16(localOffset + 26, true);
    expect(decoder.decode(zip.subarray(localOffset + 30, localOffset + 30 + localNameLength))).toBe(
      name,
    );
    const dataStart = localOffset + 30 + localNameLength + view.getUint16(localOffset + 28, true);
    const stored = zip.subarray(dataStart, dataStart + compressedSize);
    const data = method === 8 ? new Uint8Array(inflateRawSync(stored)) : stored;
    entries.push({ name, flags, method, crc, compressedSize, size, time, date, data });
  }
  expect(p).toBe(eocd);
  return entries;
}
