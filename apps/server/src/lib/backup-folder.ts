import { fileURLToPath } from "node:url";
import type { BackupFolderKind, BackupStatus } from "@trebuchet/schema";

// tenant-store.ts の DEFAULT_DATA_DIR と同じく import.meta.url からリポジトリ直下を求める。
// TREBUCHET_DATA_DIR とは独立した場所にする。
const DEFAULT_BACKUP_DIR = fileURLToPath(new URL("../../../../bak", import.meta.url));

/** 読み取り専用。既定先の作成は実行中に行い、失敗を backup_runs に残す。 */
export function resolveBackupFolder(
  configuredFolder: string | undefined,
): Pick<BackupStatus, "folder" | "folderSource"> {
  if (configuredFolder !== undefined) {
    return { folder: configuredFolder, folderSource: "configured" };
  }
  return {
    folder: process.env.TREBUCHET_DEFAULT_BACKUP_DIR ?? DEFAULT_BACKUP_DIR,
    folderSource: "default",
  };
}

/**
 * 設定した置き場所（絶対パス。呼び出し側で realpath を通す）が、Mac の外へ同期される場所か、
 * 外部ディスクか、それ以外かをパスの前の方だけで見分ける。ファイルシステムには触れない。
 * `home` はホームディレクトリ（`os.homedir()`）。
 */
export function classifyBackupFolder(
  folder: string,
  home: string,
): Exclude<BackupFolderKind, "default"> {
  const path = folder.replace(/\/+$/, "");
  // 親の直下に名前が 1 つ以上続くときだけ一致（親そのもの・名前が似ているだけの場所は除く）
  const under = (parent: string) => path.startsWith(`${parent}/`);
  if (under(`${home}/Library/CloudStorage`) || under(`${home}/Library/Mobile Documents`)) {
    return "cloud";
  }
  if (under("/Volumes")) return "external";
  return "local";
}
