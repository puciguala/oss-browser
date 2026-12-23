import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";

/** 读取 GitHub Release 的 latest.json；没有新版本时返回 null。 */
export function checkForUpdate(): Promise<Update | null> {
  return check();
}

/** 下载并安装更新，成功后重启应用。onProgress 为 0-100，总大小未知时为 null。 */
export async function installUpdate(update: Update, onProgress?: (percent: number | null) => void) {
  let total: number | undefined;
  let downloaded = 0;
  await update.downloadAndInstall((event) => {
    if (event.event === "Started") {
      total = event.data.contentLength;
      onProgress?.(null);
    } else if (event.event === "Progress") {
      downloaded += event.data.chunkLength;
      onProgress?.(total ? Math.min(100, Math.floor((downloaded / total) * 100)) : null);
    } else {
      onProgress?.(100);
    }
  });
  await relaunch();
}
