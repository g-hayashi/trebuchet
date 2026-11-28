import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { classifyBackupFolder, resolveBackupFolder } from "../src/lib/backup-folder.ts";

afterEach(() => vi.unstubAllEnvs());

describe("バックアップの置き場所", () => {
  it("未設定なら data の設定に依存せずリポジトリ直下の bak を返す（書き込まない）", () => {
    vi.stubEnv("TREBUCHET_DEFAULT_BACKUP_DIR", undefined);
    vi.stubEnv("TREBUCHET_DATA_DIR", "/synthetic-other-data");
    expect(resolveBackupFolder(undefined)).toEqual({
      folder: fileURLToPath(new URL("../../../bak", import.meta.url)),
      folderSource: "default",
    });
  });

  it("環境変数で既定を上書きでき、明示した設定が優先する", () => {
    const folder = fileURLToPath(new URL("../../../.tmp/default-backup", import.meta.url));
    vi.stubEnv("TREBUCHET_DEFAULT_BACKUP_DIR", folder);
    expect(resolveBackupFolder(undefined)).toEqual({ folder, folderSource: "default" });
    expect(resolveBackupFolder("/synthetic-configured")).toEqual({
      folder: "/synthetic-configured",
      folderSource: "configured",
    });
  });
});

describe("置き場所の種類", () => {
  const home = "/Users/me";

  it.each([
    ["/Users/me/Library/CloudStorage/GoogleDrive-me@example.com/マイドライブ/bak", "cloud"],
    ["/Users/me/Library/CloudStorage/Dropbox/bak", "cloud"],
    ["/Users/me/Library/Mobile Documents/com~apple~CloudDocs/bak", "cloud"],
    ["/Volumes/USB/bak", "external"],
    ["/Users/me/Desktop/bak", "local"],
    ["/Users/me/Documents/bak/", "local"],
  ])("%s は %s", (folder, kind) => {
    expect(classifyBackupFolder(folder, home)).toBe(kind);
  });

  it("名前の前の方が似ているだけの場所は、同期・外部ディスクにしない", () => {
    expect(classifyBackupFolder("/Users/me/Library/CloudStorageX/bak", home)).toBe("local");
    expect(classifyBackupFolder("/Users/other/Library/CloudStorage/Dropbox", home)).toBe("local");
    expect(classifyBackupFolder("/VolumesX/bak", home)).toBe("local");
  });

  it("同期の親や /Volumes そのものは、中身がどこへ行くか分からないので local", () => {
    expect(classifyBackupFolder("/Users/me/Library/CloudStorage", home)).toBe("local");
    expect(classifyBackupFolder("/Volumes", home)).toBe("local");
  });
});
