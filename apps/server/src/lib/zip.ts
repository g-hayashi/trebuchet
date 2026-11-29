import { crc32, deflateRawSync } from "node:zlib";

/**
 * 書き出し（016）の ZIP を作る。依存を足さず、`node:zlib` の `deflateRawSync`・`crc32` で作る。
 * 全体をメモリーで組み立てて返す（ディスクに残さない）。ZIP64・暗号化・コメント・拡張フィールドは使わない
 */

export type ZipFile = { path: string; data: Uint8Array };

export type ZipOptions = {
  /** 全ファイルの更新日時。DOS 形式（UTC の日付・時刻）で書く。既定は固定（同じ入力から同じバイト列を作る） */
  modifiedAt?: Date;
};

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const VERSION_NEEDED = 20;
/** 汎用フラグの bit 11: ファイル名・コメントは UTF-8 */
const FLAG_UTF8 = 0x0800;
const METHOD_STORED = 0;
const METHOD_DEFLATE = 8;
const MAX_16 = 0xffff;
const MAX_32 = 0xffffffff;
/** 既定の更新日時（1980-01-01 00:00:00。DOS 形式の最小） */
const DEFAULT_MODIFIED_AT = new Date(Date.UTC(1980, 0, 1, 0, 0, 0));

/** DOS 形式の日付・時刻（1980〜2107 年、時刻は 2 秒単位） */
function dosDateTime(at: Date): { date: number; time: number } {
  const year = Math.min(Math.max(at.getUTCFullYear(), 1980), 2107);
  return {
    date: ((year - 1980) << 9) | ((at.getUTCMonth() + 1) << 5) | at.getUTCDate(),
    time: (at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | (at.getUTCSeconds() >> 1),
  };
}

type Prepared = {
  name: Uint8Array;
  method: number;
  crc: number;
  size: number;
  body: Uint8Array;
  offset: number;
};

/** 小さなバイト列の書き手（リトルエンディアン） */
class Writer {
  readonly bytes: Uint8Array<ArrayBuffer>;
  private readonly view: DataView;
  offset = 0;

  constructor(length: number) {
    this.bytes = new Uint8Array(length);
    this.view = new DataView(this.bytes.buffer);
  }

  u16(value: number): void {
    this.view.setUint16(this.offset, value, true);
    this.offset += 2;
  }

  u32(value: number): void {
    this.view.setUint32(this.offset, value, true);
    this.offset += 4;
  }

  raw(data: Uint8Array): void {
    this.bytes.set(data, this.offset);
    this.offset += data.length;
  }
}

/**
 * ファイルの一覧から ZIP を作る。ファイル名は UTF-8（フラグの bit 11）、`/` でフォルダを区切る。
 * 0 バイトのファイルは無圧縮、ほかは deflate。名前が空・重複・65535 バイト超、ファイルが 65535 個超、
 * 全体が 4 GiB 以上のときは RangeError（ZIP64 は作らない）
 */
export function createZip(
  files: readonly ZipFile[],
  options: ZipOptions = {},
): Uint8Array<ArrayBuffer> {
  const { date, time } = dosDateTime(options.modifiedAt ?? DEFAULT_MODIFIED_AT);
  const encoder = new TextEncoder();
  if (files.length > MAX_16) throw new RangeError("ZIP のファイルが多すぎます");

  const seen = new Set<string>();
  const prepared: Prepared[] = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.path);
    if (name.length === 0 || name.length > MAX_16) {
      throw new RangeError(`ZIP のファイル名の長さが正しくありません: ${file.path.slice(0, 40)}`);
    }
    if (seen.has(file.path)) throw new RangeError(`ZIP のファイル名が重複しています: ${file.path}`);
    seen.add(file.path);

    const empty = file.data.length === 0;
    const body = empty ? file.data : new Uint8Array(deflateRawSync(file.data));
    prepared.push({
      name,
      method: empty ? METHOD_STORED : METHOD_DEFLATE,
      crc: empty ? 0 : crc32(file.data),
      size: file.data.length,
      body,
      offset,
    });
    offset += 30 + name.length + body.length;
  }

  const centralSize = prepared.reduce((sum, p) => sum + 46 + p.name.length, 0);
  const total = offset + centralSize + 22;
  if (total > MAX_32) throw new RangeError("ZIP が大きすぎます（4 GiB 未満にしてください）");

  const out = new Writer(total);
  for (const p of prepared) {
    out.u32(LOCAL_HEADER);
    out.u16(VERSION_NEEDED);
    out.u16(FLAG_UTF8);
    out.u16(p.method);
    out.u16(time);
    out.u16(date);
    out.u32(p.crc);
    out.u32(p.body.length);
    out.u32(p.size);
    out.u16(p.name.length);
    out.u16(0); // 拡張フィールドなし
    out.raw(p.name);
    out.raw(p.body);
  }
  for (const p of prepared) {
    out.u32(CENTRAL_HEADER);
    out.u16(VERSION_NEEDED); // 作ったバージョン
    out.u16(VERSION_NEEDED);
    out.u16(FLAG_UTF8);
    out.u16(p.method);
    out.u16(time);
    out.u16(date);
    out.u32(p.crc);
    out.u32(p.body.length);
    out.u32(p.size);
    out.u16(p.name.length);
    out.u16(0); // 拡張フィールドなし
    out.u16(0); // コメントなし
    out.u16(0); // ディスク番号
    out.u16(0); // 内部属性
    out.u32(0); // 外部属性
    out.u32(p.offset);
    out.raw(p.name);
  }
  out.u32(END_OF_CENTRAL_DIRECTORY);
  out.u16(0); // このディスク
  out.u16(0); // 中央ディレクトリのあるディスク
  out.u16(prepared.length);
  out.u16(prepared.length);
  out.u32(centralSize);
  out.u32(offset);
  out.u16(0); // コメントなし
  return out.bytes;
}
