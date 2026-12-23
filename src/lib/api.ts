import { invoke } from "@tauri-apps/api/core";
import type {
  AccountInput,
  AccountMeta,
  AppInfo,
  Favorite,
  FavoriteGroup,
  BucketInfo,
  ListResult,
  ObjectMeta,
  ShareInfo,
  Settings,
  TransferTask,
} from "./types";

export const api = {
  accounts: () => invoke<AccountMeta[]>("accounts_list"),
  login: (input: AccountInput) => invoke<BucketInfo[]>("login", { input }),
  removeAccount: (id: string) => invoke<void>("account_remove", { id }),

  buckets: (account: string) => invoke<BucketInfo[]>("buckets_list", { account }),

  objects: (account: string, bucket: string, prefix: string, token: string) =>
    invoke<ListResult>("objects_list", { account, bucket, prefix, token }),
  meta: (account: string, bucket: string, key: string) =>
    invoke<ObjectMeta>("object_meta", { account, bucket, key }),
  createFolder: (account: string, bucket: string, prefix: string) =>
    invoke<void>("folder_create", { account, bucket, prefix }),
  deleteObjects: (account: string, bucket: string, keys: string[]) =>
    invoke<void>("objects_delete", { account, bucket, keys }),
  rename: (account: string, bucket: string, key: string, newName: string) =>
    invoke<void>("object_rename", { account, bucket, key, newName }),
  backup: (account: string, bucket: string, key: string) =>
    invoke<string>("object_backup", { account, bucket, key }),
  copy: (
    account: string,
    srcBucket: string,
    srcKeys: string[],
    dstBucket: string,
    dstPrefix: string,
    isMove: boolean,
  ) =>
    invoke<number>("objects_copy", {
      account,
      srcBucket,
      srcKeys,
      dstBucket,
      dstPrefix,
      isMove,
    }),
  shareInfo: (account: string, bucket: string, key: string, expires: number) =>
    invoke<ShareInfo>("share_info", { account, bucket, key, expires }),
  openUrl: (url: string) => invoke<void>("open_url", { url }),
  text: (account: string, bucket: string, key: string, limit: number) =>
    invoke<string>("object_text", { account, bucket, key, limit }),
  transfers: () => invoke<TransferTask[]>("transfers_list"),
  uploadPaths: (account: string, bucket: string, prefix: string, paths: string[]) =>
    invoke<number>("upload_paths", { account, bucket, prefix, paths }),
  downloadObjects: (
    account: string,
    bucket: string,
    keys: string[],
    destDir: string,
  ) => invoke<number>("download_objects", { account, bucket, keys, destDir }),
  pause: (id: string) => invoke<void>("transfer_pause", { id }),
  resume: (id: string) => invoke<void>("transfer_resume", { id }),
  cancel: (id: string) => invoke<void>("transfer_cancel", { id }),
  remove: (id: string) => invoke<void>("transfer_remove", { id }),
  clearFinished: () => invoke<void>("transfers_clear_finished"),

  settings: () => invoke<Settings>("settings_get"),
  saveSettings: (settings: Settings) => invoke<void>("settings_save", { settings }),
  favorites: () => invoke<Favorite[]>("bookmarks_list"),
  addFavorite: (label: string, bucket: string, prefix: string) =>
    invoke<Favorite>("bookmark_add", { label, bucket, prefix }),
  removeFavorite: (id: string) => invoke<void>("bookmark_remove", { id }),
  renameFavorite: (id: string, label: string) =>
    invoke<void>("bookmark_rename", { id, label }),
  groups: () => invoke<FavoriteGroup[]>("groups_list"),
  createGroup: (label: string) => invoke<FavoriteGroup>("group_create", { label }),
  renameGroup: (id: string, label: string) => invoke<void>("group_rename", { id, label }),
  deleteGroup: (id: string) => invoke<void>("group_delete", { id }),
  setFavoriteGroup: (id: string, group: string) =>
    invoke<void>("bookmark_set_group", { id, group }),

  dragOut: (account: string, bucket: string, key: string) =>
    invoke<string>("drag_out", { account, bucket, key }),

  appInfo: () => invoke<AppInfo>("app_info"),
  downloadDir: () => invoke<string>("default_download_dir"),
  reveal: (path: string) => invoke<void>("reveal", { path }),
};
