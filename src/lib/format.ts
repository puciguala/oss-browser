export function fmtBytes(value: number): string {
  if (!value || value < 0) return "—";
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  let size = value;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  const digits = size >= 100 || unit === 0 ? 0 : size >= 10 ? 1 : 2;
  return `${size.toFixed(digits)} ${units[unit]}`;
}

export function fmtSpeed(value: number): string {
  if (!value) return "";
  return `${fmtBytes(value)}/s`;
}

export function fmtDate(input: string | number | undefined): string {
  if (!input) return "—";
  const date =
    typeof input === "number" ? new Date(input) : new Date(input);
  if (Number.isNaN(date.getTime())) return String(input);
  const now = new Date();
  const sameYear = date.getFullYear() === now.getFullYear();
  const pad = (n: number) => String(n).padStart(2, "0");
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  if (date.toDateString() === now.toDateString()) return `今天 ${time}`;
  const y = sameYear ? "" : `${date.getFullYear()}-`;
  return `${y}${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${time}`;
}

export function fmtDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  if (seconds < 60) return `${Math.round(seconds)} 秒`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} 分`;
  return `${(seconds / 3600).toFixed(1)} 小时`;
}

export function extOf(name: string): string {
  const index = name.lastIndexOf(".");
  return index > 0 ? name.slice(index + 1).toLowerCase() : "";
}

export function baseName(key: string): string {
  const trimmed = key.endsWith("/") ? key.slice(0, -1) : key;
  const index = trimmed.lastIndexOf("/");
  return index >= 0 ? trimmed.slice(index + 1) : trimmed;
}

export function parentKey(key: string): string {
  const trimmed = key.endsWith("/") ? key.slice(0, -1) : key;
  const index = trimmed.lastIndexOf("/");
  return index >= 0 ? trimmed.slice(0, index + 1) : "";
}

export function joinPrefix(prefix: string, name: string): string {
  if (!prefix) return name;
  return prefix.endsWith("/") ? `${prefix}${name}` : `${prefix}/${name}`;
}

export type PreviewKind =
  | "image"
  | "video"
  | "audio"
  | "pdf"
  | "text"
  | "other";

export function previewKind(name: string): PreviewKind {
  const ext = extOf(name);
  if (["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif", "ico"].includes(ext))
    return "image";
  if (["mp4", "mov", "webm", "m4v", "mkv"].includes(ext)) return "video";
  if (["mp3", "wav", "ogg", "flac", "m4a", "aac"].includes(ext)) return "audio";
  if (ext === "pdf") return "pdf";
  if (
    [
      "txt", "md", "json", "xml", "yaml", "yml", "js", "mjs", "cjs", "ts", "tsx",
      "jsx", "css", "scss", "html", "htm", "svg", "sh", "bash", "zsh", "py", "rs",
      "go", "java", "c", "h", "cpp", "hpp", "sql", "log", "ini", "conf", "toml",
      "env", "properties", "gradle", "kt", "swift", "php", "rb", "lua", "dockerfile",
    ].includes(ext)
  )
    return "text";
  return "other";
}

export function storageLabel(value: string): string {
  switch (value) {
    case "Standard":
    case "":
      return "标准";
    case "IA":
      return "低频";
    case "Archive":
      return "归档";
    case "ColdArchive":
      return "冷归档";
    case "DeepColdArchive":
      return "深度冷归档";
    default:
      return value;
  }
}

export function kindOf(name: string): "folder" | "image" | "video" | "audio" | "archive" | "doc" | "code" | "file" {
  const ext = extOf(name);
  if (["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif", "ico"].includes(ext))
    return "image";
  if (["mp4", "mov", "webm", "m4v", "mkv", "avi"].includes(ext)) return "video";
  if (["mp3", "wav", "ogg", "flac", "m4a", "aac"].includes(ext)) return "audio";
  if (["zip", "rar", "7z", "tar", "gz", "tgz", "bz2", "xz"].includes(ext)) return "archive";
  if (["doc", "docx", "xls", "xlsx", "ppt", "pptx", "pdf", "pages", "numbers", "key"].includes(ext))
    return "doc";
  if (
    ["js", "ts", "tsx", "jsx", "json", "html", "css", "py", "rs", "go", "java",
      "sh", "yml", "yaml", "xml", "sql", "md", "toml"].includes(ext)
  )
    return "code";
  return "file";
}
