import { type TempDataDir, useTempDataDir } from "@trebuchet/db/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { app as realApp } from "../src/app.ts";
import {
  accountLookup,
  app,
  createTestEntity,
  errorOf,
  postSimpleJournal,
  TEST_HOST,
  TEST_ORIGIN,
} from "./helpers.ts";
import { readZip } from "./zip-reader.ts";

// 016: GET /api/entities/:entityId/export/:year（年度の書き出しの ZIP）

const PATHS = [
  "仕訳.csv",
  "freee形式_仕訳帳.csv",
  "固定資産台帳.csv",
  "源泉徴収.csv",
  "証憑.csv",
  "帳票/仕訳帳.csv",
  "帳票/総勘定元帳.csv",
  "帳票/試算表.csv",
  "帳票/損益計算書.csv",
  "帳票/貸借対照表.csv",
];

let tmp: TempDataDir;
beforeEach(() => {
  tmp = useTempDataDir("server-export-api");
});
afterEach(() => tmp.cleanup());

const exportUrl = (entityId: string, year: string | number) =>
  `/api/entities/${entityId}/export/${year}`;

describe("GET /export/:year", () => {
  it("200: ZIP を attachment で返し、中のファイル名は書き出しの順。中身は UTF-8 の CSV", async () => {
    const entityId = await createTestEntity();
    const accountId = await accountLookup(entityId);
    await postSimpleJournal(entityId, accountId, "普通預金", "売上高", 110_000, "2026-03-01");

    const res = await app.request(exportUrl(entityId, 2026));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/zip");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const disposition = res.headers.get("Content-Disposition") ?? "";
    expect(disposition).toMatch(/^attachment; filename="trebuchet-export-2026\.zip"/);
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");

    const entries = readZip(new Uint8Array(await res.arrayBuffer()));
    expect(entries.map((e) => e.name)).toEqual(PATHS);
    // BOM 付き UTF-8（TextDecoder は既定で BOM を除くので、先頭のバイトを見る）
    expect([...(entries[0]?.data.subarray(0, 3) ?? [])]).toEqual([0xef, 0xbb, 0xbf]);
    const journals = new TextDecoder().decode(entries[0]?.data);
    expect(journals.startsWith("仕訳ID,")).toBe(true);
    expect(journals).toContain("普通預金");
    expect(journals).toContain("110000");
  });

  it("会計期間がない年度は 400 VALIDATION", async () => {
    const entityId = await createTestEntity();
    const res = await app.request(exportUrl(entityId, 2031));
    expect(res.status).toBe(400);
    expect((await errorOf(res)).code).toBe("VALIDATION");
  });

  it("4 桁の数字でない年は 400", async () => {
    const entityId = await createTestEntity();
    for (const year of ["abc", "26", "20266"]) {
      const res = await app.request(exportUrl(entityId, year));
      expect(res.status, year).toBe(400);
    }
  });

  it("存在しない事業体は 404", async () => {
    const res = await app.request(exportUrl("0191f5a0-0000-7000-8000-000000000000", 2026));
    expect(res.status).toBe(404);
  });

  it("サインインしていなければ 401 UNAUTHENTICATED（ZIP を返さない）", async () => {
    const entityId = await createTestEntity();
    const res = await realApp.request(exportUrl(entityId, 2026), {
      headers: { Host: TEST_HOST, Origin: TEST_ORIGIN },
    });
    expect(res.status).toBe(401);
    expect((await errorOf(res)).code).toBe("UNAUTHENTICATED");
  });
});
