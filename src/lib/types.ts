export interface AccountMeta {
  id: string;
  label: string;
  region: string;
  endpoint: string;
  lastUsed: number;
}

export interface AccountInput {
  id: string;
  secret: string;
  region: string;
  endpoint: string;
  label: string;
}

export interface BucketInfo {
  name: string;
  region: string;
  created: string;
}

export interface ObjectEntry {
  key: string;
  name: string;
  isDir: boolean;
  size: number;
  lastModified: string;
  storageClass: string;
  etag: string;
}

export interface ListResult {
  entries: ObjectEntry[];
  nextToken: string;
  truncated: boolean;
}

export interface MetaPair {
  name: string;
  value: string;
}

export interface ObjectMeta {
  key: string;
  size: number;
  contentType: string;
  etag: string;
  lastModified: string;
  storageClass: string;
  contentDisposition: string;
  cacheControl: string;
  userMeta: MetaPair[];
}

export type TaskKind = "upload" | "download";
export type TaskStatus =
  | "queued"
  | "running"
  | "paused"
  | "done"
  | "failed"
  | "canceled";

export interface PartCheckpoint {
  number: number;
  etag: string;
}

export interface TransferTask {
  id: string;
  kind: TaskKind;
  account: string;
  bucket: string;
  key: string;
  name: string;
  localPath: string;
  size: number;
  transferred: number;
  status: TaskStatus;
  error: string;
  speed: number;
  createdAt: number;
  partSize: number;
  uploadId: string;
  parts: PartCheckpoint[];
  batch?: string;
}

export interface Settings {
  uploadConcurrency: number;
  downloadConcurrency: number;
  partSizeMb: number;
  retries: number;
  thumbnails: boolean;
  notifications: boolean;
  lastAccount: string;
  /** auto 跟随系统，或 light / dark 固定 */
  theme: "auto" | "light" | "dark";
  /** 启动时自动检查 GitHub 上的新版本 */
  autoCheckUpdates: boolean;
  /** 发现新版本后不询问，直接下载安装并重启 */
  autoInstallUpdates: boolean;
}

/** 收藏项：prefix 为空表示收藏的是桶，否则是目录。 */
export interface Favorite {
  id: string;
  label: string;
  bucket: string;
  prefix: string;
  /** 分组 id，空表示未分组 */
  group?: string;
}

export interface FavoriteGroup {
  id: string;
  label: string;
}

export interface ShareUrl {
  label: string;
  url: string;
  signed: boolean;
}

export interface ShareInfo {
  acl: string;
  public: boolean;
  urls: ShareUrl[];
}

export interface AppInfo {
  version: string;
  dataDir: string;
  native: boolean;
}
