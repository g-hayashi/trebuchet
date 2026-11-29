/** RFC 5987 の `filename*` の値（`'()*` も符号化する） */
const encodeRfc5987 = (name: string): string =>
  encodeURIComponent(name).replace(
    /['()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );

/** `filename=` の代わり（ASCII の範囲に収める。引用符・バックスラッシュ・制御文字は `_`） */
const asciiFallback = (name: string): string => name.replace(/[^\x20-\x7e]|["\\]/g, "_");

/**
 * ダウンロードさせる応答の `Content-Disposition`（`attachment`）。日本語を含む名前は、
 * `filename=` に ASCII の代わりの名前、`filename*` に UTF-8 の名前を入れる（010・016）
 */
export const attachmentDisposition = (name: string): string =>
  `attachment; filename="${asciiFallback(name)}"; filename*=UTF-8''${encodeRfc5987(name)}`;
