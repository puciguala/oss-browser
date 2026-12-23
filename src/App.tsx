import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import type { Update } from "@tauri-apps/plugin-updater";
import { startDrag } from "@crabnebula/tauri-plugin-drag";
import { modKey } from "./lib/platform";
import { checkForUpdate, installUpdate } from "./lib/updater";
import {
  ArrowUp,
  ClipboardPaste,
  CloudOff,
  Copy,
  DatabaseBackup,
  Download,
  FileArchive,
  FileCode2,
  FileQuestion,
  FileText as FileTextIcon,
  Film,
  FolderHeart,
  FolderInput,
  FolderPlus,
  FolderUp,
  Image as ImageIcon,
  Info,
  LayoutGrid,
  List,
  MoreHorizontal,
  Music,
  Pencil,
  RefreshCw,
  Scissors,
  Search,
  Share2,
  Star,
  StarOff,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { api } from "./lib/api";
import type {
  AccountMeta,
  AppInfo,
  BucketInfo,
  Favorite,
  FavoriteGroup,
  ListResult,
  ObjectEntry,
  ShareInfo,
  Settings,
  TransferTask,
} from "./lib/types";
import { baseName, fmtBytes, fmtDate, kindOf, parentKey } from "./lib/format";
import {
  Button,
  ContextMenu,
  EmptyState,
  IconButton,
  Segmented,
  PulseLoader,
  ToastProvider,
  cx,
  useToast,
} from "./ui";
import type { MenuItem } from "./ui";
import logo from "./assets/logo.png";
import { Sidebar } from "./Sidebar";
import { TabBar } from "./Tabs";
import type { TabLocation } from "./Tabs";
import { Transfers } from "./Transfers";
import { Preview } from "./Preview";
import { Login } from "./Login";
import {
  AccountDialog,
  ConfirmDialog,
  MetaDialog,
  MoveDialog,
  PromptDialog,
  SettingsDialog,
  ShareDialog,
} from "./Dialogs";

const DEFAULT_SETTINGS: Settings = {
  uploadConcurrency: 3,
  downloadConcurrency: 3,
  partSizeMb: 8,
  retries: 3,
  thumbnails: true,
  notifications: true,
  lastAccount: "",
  theme: "auto",
  autoCheckUpdates: true,
  autoInstallUpdates: false,
};

type SortKey = "name" | "size" | "time";
interface Sort {
  key: SortKey;
  dir: 1 | -1;
}

type ModalState =
  | { kind: "newFolder" }
  | { kind: "favRename"; item: Favorite }
  | { kind: "groupNew" }
  | { kind: "groupRename"; group: FavoriteGroup }
  | { kind: "rename"; entry: ObjectEntry }
  | { kind: "delete"; entries: ObjectEntry[] }
  | { kind: "share"; entry: ObjectEntry }
  | { kind: "meta"; entry: ObjectEntry }
  | { kind: "move"; entries: ObjectEntry[] }
  | { kind: "settings" }
  | { kind: "account"; id?: string }
  | null;

interface Clip {
  keys: string[];
  mode: "copy" | "cut";
  bucket: string;
}

const newId = () => crypto.randomUUID();

function kindIcon(kind: ReturnType<typeof kindOf>, size = 15) {
  switch (kind) {
    case "image":
      return <ImageIcon size={size} style={{ color: "var(--pink)" }} />;
    case "video":
      return <Film size={size} style={{ color: "var(--accent)" }} />;
    case "audio":
      return <Music size={size} style={{ color: "var(--cyan)" }} />;
    case "archive":
      return <FileArchive size={size} style={{ color: "var(--muted)" }} />;
    case "doc":
      return <FileTextIcon size={size} style={{ color: "var(--cyan)" }} />;
    case "code":
      return <FileCode2 size={size} style={{ color: "var(--accent)" }} />;
    default:
      return <FileQuestion size={size} style={{ color: "var(--muted-2)" }} />;
  }
}

function Thumb({ account, bucket, entry }: { account: string; bucket: string; entry: ObjectEntry }) {
  const ref = useRef<HTMLDivElement>(null);
  const [url, setUrl] = useState("");

  useEffect(() => {
    const element = ref.current;
    if (!element || url) return;
    const observer = new IntersectionObserver(
      (records) => {
        if (records.some((record) => record.isIntersecting)) {
          observer.disconnect();
          api
            .shareInfo(account, bucket, entry.key, 900)
            .then((info: ShareInfo) => setUrl(info.urls[0]?.url ?? ""))
            .catch(() => {});
        }
      },
      { rootMargin: "240px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [account, bucket, entry.key, url]);

  return (
    <div
      ref={ref}
      className="flex h-full w-full items-center justify-center overflow-hidden"
      style={{ background: "var(--row-hover)" }}
    >
      {url ? (
        <img src={url} alt="" className="h-full w-full object-cover" draggable={false} />
      ) : (
        kindIcon(kindOf(entry.name), 22)
      )}
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <Shell />
    </ToastProvider>
  );
}

function Shell() {
  const toast = useToast();
  const [booting, setBooting] = useState(true);
  const [appInfo, setAppInfo] = useState<AppInfo>({ version: "", dataDir: "", native: true });
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [accounts, setAccounts] = useState<AccountMeta[]>([]);
  const [accountId, setAccountId] = useState("");
  const [buckets, setBuckets] = useState<BucketInfo[]>([]);
  const [favorites, setFavorites] = useState<Favorite[]>([]);
  const [groups, setGroups] = useState<FavoriteGroup[]>([]);
  const [downloadDir, setDownloadDir] = useState("");

  const [tabs, setTabs] = useState<TabLocation[]>([{ id: newId(), bucket: "", prefix: "" }]);
  const [activeTab, setActiveTab] = useState(tabs[0].id);
  const current = tabs.find((tab) => tab.id === activeTab) ?? tabs[0];
  const bucket = current?.bucket ?? "";
  const prefix = current?.prefix ?? "";

  const [entries, setEntries] = useState<ObjectEntry[]>([]);
  const [nextToken, setNextToken] = useState("");
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Sort>({ key: "name", dir: 1 });
  const [view, setView] = useState<"list" | "grid">(
    (localStorage.getItem("view") as "list" | "grid") || "list",
  );
  const [sel, setSel] = useState<string[]>([]);
  const [transfers, setTransfers] = useState<TransferTask[]>([]);
  const [clip, setClip] = useState<Clip | null>(null);
  const [modal, setModal] = useState<ModalState>(null);
  const [pendingUpdate, setPendingUpdate] = useState<Update | null>(null);
  const [preview, setPreview] = useState<ObjectEntry | null>(null);
  const [showTransfers, setShowTransfers] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const marqueeRef = useRef<{ x: number; y: number; active: boolean } | null>(null);
  const suppressClick = useRef(false);
  const focusTabs = useRef(false);
  const [marquee, setMarquee] = useState<{ left: number; top: number; width: number; height: number } | null>(
    null,
  );
  const lastClicked = useRef<number>(-1);

  const stateRef = useRef({ accountId, bucket, prefix, tabs, activeTab, sel, clip, settings, downloadDir });
  stateRef.current = { accountId, bucket, prefix, tabs, activeTab, sel, clip, settings, downloadDir };
  const reloadRef = useRef<() => void>(() => {});
  const reloadTimer = useRef<number | null>(null);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const mode = settings.theme ?? "auto";
      document.documentElement.dataset.theme =
        mode === "auto" ? (media.matches ? "dark" : "light") : mode;
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [settings.theme]);

  // 记录最后一次点击落在页签条还是别处：⌘W 据此决定关页签还是关窗口
  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      focusTabs.current = Boolean(target?.closest("[data-tabbar]"));
    };
    window.addEventListener("mousedown", onDown, true);
    return () => window.removeEventListener("mousedown", onDown, true);
  }, []);

  // 列表内按住拖动框选
  useEffect(() => {
    const onMove = (event: MouseEvent) => {
      const start = marqueeRef.current;
      if (!start) return;
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      if (!start.active) {
        if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
        start.active = true;
      }
      const left = Math.min(start.x, event.clientX);
      const top = Math.min(start.y, event.clientY);
      const width = Math.abs(dx);
      const height = Math.abs(dy);
      setMarquee({ left, top, width, height });
      const host = listRef.current;
      if (!host) return;
      const hit: string[] = [];
      host.querySelectorAll<HTMLElement>("[data-row]").forEach((node) => {
        const rect = node.getBoundingClientRect();
        if (rect.left < left + width && rect.right > left && rect.top < top + height && rect.bottom > top) {
          const key = node.dataset.row;
          if (key) hit.push(key);
        }
      });
      setSel(hit);
      suppressClick.current = true;
    };
    const onUp = () => {
      const start = marqueeRef.current;
      marqueeRef.current = null;
      setMarquee(null);
      if (start?.active) {
        window.setTimeout(() => {
          suppressClick.current = false;
        }, 0);
      }
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, []);

  const account = accounts.find((item) => item.id === accountId) ?? null;
  const favoriteId = favorites.find((item) => item.bucket === bucket && item.prefix === prefix)?.id;

  // ---------- navigation ----------

  const activateTab = useCallback((id: string) => {
    setActiveTab(id);
    setSel([]);
    setSearch("");
    setSearchInput("");
  }, []);

  const openLocation = useCallback(
    (nextBucket: string, nextPrefix: string, forceNew = false) => {
      const { tabs: list, activeTab: active } = stateRef.current;
      if (!forceNew) {
        const existing = list.find((tab) => tab.bucket === nextBucket && tab.prefix === nextPrefix);
        if (existing) {
          activateTab(existing.id);
          return;
        }
      }
      const target = list.find((tab) => tab.id === active);
      if (target && !target.bucket && !forceNew) {
        setTabs((prev) =>
          prev.map((tab) => (tab.id === active ? { ...tab, bucket: nextBucket, prefix: nextPrefix } : tab)),
        );
        setSel([]);
        return;
      }
      const id = newId();
      setTabs((prev) => [...prev, { id, bucket: nextBucket, prefix: nextPrefix }]);
      activateTab(id);
    },
    [activateTab],
  );

  const closeTab = useCallback((id: string) => {
    const { tabs: list, activeTab: active } = stateRef.current;
    if (list.length <= 1) {
      const blank: TabLocation = { id: newId(), bucket: "", prefix: "" };
      setTabs([blank]);
      setActiveTab(blank.id);
      setSel([]);
      return;
    }
    const index = list.findIndex((tab) => tab.id === id);
    const next = list.filter((tab) => tab.id !== id);
    setTabs(next);
    if (id === active) setActiveTab((next[Math.max(0, index - 1)] ?? next[0]).id);
    setSel([]);
  }, []);

  const closeOtherTabs = useCallback(
    (id: string) => {
      const kept = stateRef.current.tabs.find((tab) => tab.id === id);
      if (!kept) return;
      setTabs([kept]);
      activateTab(kept.id);
    },
    [activateTab],
  );

  const closeAllTabs = useCallback(() => {
    const blank: TabLocation = { id: newId(), bucket: "", prefix: "" };
    setTabs([blank]);
    setActiveTab(blank.id);
    setSel([]);
  }, []);

  const openTab = useCallback(() => {
    const id = newId();
    setTabs((prev) => [...prev, { id, bucket: "", prefix: "" }]);
    activateTab(id);
  }, [activateTab]);

  const navigate = useCallback((nextBucket: string, nextPrefix: string) => {
    const active = stateRef.current.activeTab;
    setTabs((prev) =>
      prev.map((tab) => (tab.id === active ? { ...tab, bucket: nextBucket, prefix: nextPrefix } : tab)),
    );
    setSel([]);
    setSearch("");
    setSearchInput("");
  }, []);

  const goUp = useCallback(() => {
    if (!stateRef.current.prefix) return;
    navigate(stateRef.current.bucket, parentKey(stateRef.current.prefix));
  }, [navigate]);

  const reload = useCallback(() => setRefreshKey((value) => value + 1), []);
  reloadRef.current = reload;

  // 批量上传时每个文件完成都会触发一次；合并到最多 1.2s 一次，避免列表请求风暴
  const reloadSoon = useCallback(() => {
    if (reloadTimer.current !== null) return;
    reloadTimer.current = window.setTimeout(() => {
      reloadTimer.current = null;
      reloadRef.current();
    }, 1200);
  }, []);

  // ---------- boot ----------

  function restoreTabs(account: string) {
    const fallback: TabLocation[] = [{ id: newId(), bucket: "", prefix: "" }];
    if (!account) {
      setTabs(fallback);
      setActiveTab(fallback[0].id);
      return;
    }
    try {
      const raw = localStorage.getItem(`tabs:${account}`);
      if (raw) {
        const parsed = JSON.parse(raw) as { tabs: Array<{ bucket: string; prefix: string }>; active: number };
        const restored = parsed.tabs.slice(0, 12).map((tab) => ({
          id: newId(),
          bucket: tab.bucket ?? "",
          prefix: tab.prefix ?? "",
        }));
        if (restored.length > 0) {
          setTabs(restored);
          const index = Math.min(Math.max(0, parsed.active ?? 0), restored.length - 1);
          setActiveTab(restored[index].id);
          return;
        }
      }
    } catch {
      /* corrupt tab cache: fall back to a single blank tab */
    }
    setTabs(fallback);
    setActiveTab(fallback[0].id);
  }

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [info, loadedSettings, loadedAccounts, loadedFavorites, loadedGroups, loadedTasks, dir] =
          await Promise.all([
            api.appInfo(),
            api.settings(),
            api.accounts(),
            api.favorites(),
            api.groups(),
            api.transfers(),
            api.downloadDir(),
          ]);
        if (!alive) return;
        setAppInfo(info);
        setSettings(loadedSettings);
        setAccounts(loadedAccounts);
        setFavorites(loadedFavorites);
        setGroups(loadedGroups);
        setTransfers(loadedTasks);
        setDownloadDir(localStorage.getItem("downloadDir") || dir);
        const last =
          loadedAccounts.find((item: AccountMeta) => item.id === loadedSettings.lastAccount)?.id ??
          loadedAccounts[0]?.id ??
          "";
        setAccountId(last);
        restoreTabs(last);
      } catch (error) {
        toast.push("error", `初始化失败：${String(error)}`);
      } finally {
        if (alive) setBooting(false);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!accountId || booting) return;
    const activeIndex = Math.max(0, tabs.findIndex((tab) => tab.id === activeTab));
    localStorage.setItem(
      `tabs:${accountId}`,
      JSON.stringify({
        tabs: tabs.map((tab) => ({ bucket: tab.bucket, prefix: tab.prefix })),
        active: activeIndex,
      }),
    );
  }, [tabs, activeTab, accountId, booting]);

  // 启动后按设置检查更新：手动确认安装，或开启“自动下载并安装”时直接更新并重启
  const autoCheckDone = useRef(false);
  useEffect(() => {
    if (!settings.autoCheckUpdates) {
      autoCheckDone.current = false;
      return;
    }
    if (booting || !accountId || autoCheckDone.current) return;
    autoCheckDone.current = true;
    void (async () => {
      try {
        const update = await checkForUpdate();
        if (!update) return;
        if (settings.autoInstallUpdates) {
          const settle = toast.busy(`正在下载并安装 v${update.version}…`);
          try {
            await installUpdate(update);
            settle({ kind: "success", text: "更新已安装，正在重启" });
          } catch (error) {
            settle({ kind: "error", text: `自动更新失败：${String(error)}` });
          }
        } else {
          setPendingUpdate(update);
        }
      } catch (error) {
        // 启动检查失败（离线、尚未发布 Release）不打扰用户，手动检查会给出错误信息
        console.warn("检查更新失败", error);
      }
    })();
  }, [booting, accountId, settings.autoCheckUpdates, settings.autoInstallUpdates, toast]);

  useEffect(() => {
    if (view === "grid" || view === "list") localStorage.setItem("view", view);
  }, [view]);

  // ---------- data ----------

  const loadBuckets = useCallback(
    async (id: string) => {
      try {
        const list = await api.buckets(id);
        setBuckets(list);
      } catch (error) {
        toast.push("error", `加载桶列表失败：${String(error)}`);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const refreshAccounts = useCallback(async () => {
    const list = await api.accounts();
    setAccounts(list);
    return list;
  }, []);

  useEffect(() => {
    if (!accountId) {
      setBuckets([]);
      return;
    }
    void loadBuckets(accountId);
  }, [accountId, loadBuckets]);

  const commitSearch = useCallback(() => {
    setSearch(searchInput.trim());
  }, [searchInput]);

  useEffect(() => {
    if (!accountId || !bucket) {
      setEntries([]);
      setNextToken("");
      setTruncated(false);
      return;
    }
    let alive = true;
    setLoading(true);
    setListError("");
    api
      .objects(accountId, bucket, prefix + search, "")
      .then((result: ListResult) => {
        if (!alive) return;
        setEntries(result.entries);
        setNextToken(result.nextToken);
        setTruncated(result.truncated);
        setSel((prev) => prev.filter((key) => result.entries.some((entry) => entry.key === key)));
      })
      .catch((error) => {
        if (!alive) return;
        setEntries([]);
        setListError(String(error));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [accountId, bucket, prefix, search, refreshKey]);

  const loadMore = useCallback(async () => {
    if (!nextToken || loading) return;
    const { accountId: account, bucket: currentBucket, prefix: currentPrefix } = stateRef.current;
    if (!account || !currentBucket) return;
    setLoading(true);
    try {
      const result = await api.objects(account, currentBucket, currentPrefix + search, nextToken);
      setEntries((prev) => [...prev, ...result.entries]);
      setNextToken(result.nextToken);
      setTruncated(result.truncated);
    } catch (error) {
      toast.push("error", String(error));
    } finally {
      setLoading(false);
    }
  }, [loading, nextToken, search, toast]);

  useEffect(() => {
    const unlisten = listen<TransferTask>("transfer://update", (event) => {
      const task = event.payload;
      setTransfers((prev) => {
        const index = prev.findIndex((item) => item.id === task.id);
        if (index < 0) return [...prev, task];
        const next = [...prev];
        next[index] = task;
        return next;
      });
      if (
        task.status === "done" &&
        task.kind === "upload" &&
        task.bucket === stateRef.current.bucket
      ) {
        // 只有直接落在当前目录的新对象才需要刷新（子目录内容不影响当前列表）
        const rest = task.key.slice(stateRef.current.prefix.length);
        if (rest && !rest.includes("/")) reloadSoon();
      }
    });
    // 后端整批入队/恢复后只发一次 reset，这里整体拉一遍列表，避免几千条逐条事件
    const unlistenReset = listen("transfer://reset", () => {
      void api
        .transfers()
        .then((list) => setTransfers(list))
        .catch(() => {});
    });
    return () => {
      unlisten.then((fn) => fn()).catch(() => {});
      unlistenReset.then((fn) => fn()).catch(() => {});
      if (reloadTimer.current !== null) window.clearTimeout(reloadTimer.current);
    };
  }, []);

  useEffect(() => {
    const unlisten = getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type === "drop") {
        setDragOver(false);
        if (event.payload.paths.length > 0) void uploadPaths(event.payload.paths);
        return;
      }
      setDragOver(event.payload.type === "over");
    });
    return () => {
      unlisten.then((fn) => fn()).catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------- upload / download ----------

  async function uploadPaths(paths: string[]) {
    if (paths.length === 0) return;
    const { accountId: account, bucket: currentBucket, prefix: currentPrefix } = stateRef.current;
    if (!account || !currentBucket) {
      toast.push("error", "请先选择一个桶");
      return;
    }
    const settle = toast.busy(`正在加入上传队列（${paths.length} 项）…`);
    try {
      // 文件和目录可以混着拖：目录由后端递归展开
      const count = await api.uploadPaths(account, currentBucket, currentPrefix, paths);
      if (count === 0) {
        settle({ kind: "error", text: "没有可上传的文件" });
        return;
      }
      setShowTransfers(true);
      settle({ kind: "success", text: `已加入上传队列：${count} 个文件` });
    } catch (error) {
      settle({ kind: "error", text: String(error) });
    }
  }

  async function pickFiles() {
    const picked = await openDialog({ multiple: true, title: "选择要上传的文件" });
    const paths = Array.isArray(picked) ? picked : picked ? [picked] : [];
    if (paths.length === 0) return;
    await uploadPaths(paths);
  }

  async function pickFolder() {
    const picked = await openDialog({ directory: true, title: "选择要上传的文件夹" });
    if (typeof picked !== "string") return;
    await uploadPaths([picked]);
  }

  async function downloadEntries(list: ObjectEntry[]) {
    const { accountId: account, bucket: currentBucket } = stateRef.current;
    if (!account || !currentBucket || list.length === 0) return;
    const picked = await openDialog({
      directory: true,
      title: "选择下载位置",
      defaultPath: stateRef.current.downloadDir || undefined,
    });
    if (typeof picked !== "string") return;
    localStorage.setItem("downloadDir", picked);
    setDownloadDir(picked);
    try {
      const count = await api.downloadObjects(
        account,
        currentBucket,
        list.map((entry) => entry.key),
        picked,
      );
      setShowTransfers(true);
      toast.push("success", `已加入下载队列：${count} 个文件`);
    } catch (error) {
      toast.push("error", String(error));
    }
  }

  // ---------- object actions ----------

  const selectedEntries = useMemo(
    () => entries.filter((entry) => sel.includes(entry.key)),
    [entries, sel],
  );

  const sorted = useMemo(() => {
    const list = [...entries];
    list.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      let result = 0;
      if (sort.key === "name") result = a.name.localeCompare(b.name, "zh-CN");
      else if (sort.key === "size") result = a.size - b.size;
      else result = (a.lastModified || "").localeCompare(b.lastModified || "");
      return result * sort.dir;
    });
    return list;
  }, [entries, sort]);

  function toggleSort(key: SortKey) {
    setSort((prev) => (prev.key === key ? { key, dir: prev.dir === 1 ? -1 : 1 } : { key, dir: 1 }));
  }

  function handleSelect(event: React.MouseEvent, entry: ObjectEntry, index: number) {
    if (event.shiftKey && lastClicked.current >= 0) {
      const from = Math.min(lastClicked.current, index);
      const to = Math.max(lastClicked.current, index);
      const keys = sorted.slice(from, to + 1).map((item) => item.key);
      setSel((prev) => Array.from(new Set([...prev, ...keys])));
      return;
    }
    if (event.metaKey || event.ctrlKey) {
      setSel((prev) =>
        prev.includes(entry.key) ? prev.filter((key) => key !== entry.key) : [...prev, entry.key],
      );
      lastClicked.current = index;
      return;
    }
    setSel([entry.key]);
    lastClicked.current = index;
  }

  function openEntry(entry: ObjectEntry) {
    if (entry.isDir) {
      navigate(bucket, entry.key);
      return;
    }
    setPreview(entry);
  }

  async function doBackup(entry: ObjectEntry) {
    const settle = toast.busy(`正在备份 ${entry.name}…`);
    try {
      const created = await api.backup(accountId, bucket, entry.key);
      settle({ kind: "success", text: `已备份为 ${baseName(created)}` });
      reload();
    } catch (error) {
      settle({ kind: "error", text: String(error) });
    }
  }

  async function doPaste() {
    const snapshot = stateRef.current;
    if (!snapshot.clip) return;
    const count = snapshot.clip.keys.length;
    const settle = toast.busy(
      snapshot.clip.mode === "cut" ? `正在移动 ${count} 个对象…` : `正在复制 ${count} 个对象…`,
    );
    try {
      const count = await api.copy(
        snapshot.accountId,
        snapshot.clip.bucket,
        snapshot.clip.keys,
        snapshot.bucket,
        snapshot.prefix,
        snapshot.clip.mode === "cut",
      );
      if (snapshot.clip.mode === "cut") setClip(null);
      settle({ kind: "success", text: `已粘贴 ${count} 个对象` });
      reload();
    } catch (error) {
      settle({ kind: "error", text: String(error) });
    }
  }

  const toggleFavorite = useCallback(
    async (targetBucket: string, targetPrefix: string) => {
      if (!targetBucket) return;
      const existing = favorites.find(
        (item) => item.bucket === targetBucket && item.prefix === targetPrefix,
      );
      try {
        if (existing) {
          setFavorites((prev) => prev.filter((item) => item.id !== existing.id));
          await api.removeFavorite(existing.id);
          toast.push("info", targetPrefix ? "已取消收藏目录" : "已取消收藏桶");
        } else {
          const label = targetPrefix
            ? targetPrefix.replace(/\/$/, "").split("/").pop() || targetBucket
            : targetBucket;
          const created = await api.addFavorite(label, targetBucket, targetPrefix);
          setFavorites((prev) => [...prev, created]);
          toast.push("success", targetPrefix ? "已收藏目录" : "已收藏桶");
        }
      } catch (error) {
        toast.push("error", String(error));
      }
    },
    [favorites, toast],
  );

  const contextItems = (entry: ObjectEntry): MenuItem[] => {
    const many = sel.length > 1 && sel.includes(entry.key) ? selectedEntries : [entry];
    return [
      { label: "预览", shortcut: "空格", icon: <Info size={14} />, disabled: entry.isDir, onClick: () => setPreview(entry) },
      { label: "下载", icon: <Download size={14} />, onClick: () => void downloadEntries(many) },
      { divider: true, label: "" },
      {
        label: `复制${many.length > 1 ? ` ${many.length} 项` : ""}`,
        shortcut: `${modKey}C`,
        icon: <Copy size={14} />,
        onClick: () => setClip({ keys: many.map((item) => item.key), mode: "copy", bucket }),
      },
      {
        label: `剪切${many.length > 1 ? ` ${many.length} 项` : ""}`,
        shortcut: `${modKey}X`,
        icon: <Scissors size={14} />,
        onClick: () => setClip({ keys: many.map((item) => item.key), mode: "cut", bucket }),
      },
      { label: "移动到…", icon: <FolderInput size={14} />, onClick: () => setModal({ kind: "move", entries: many }) },
      { divider: true, label: "" },
      { label: "一键备份", icon: <DatabaseBackup size={14} />, disabled: entry.isDir || many.length > 1, onClick: () => void doBackup(entry) },
      { label: "重命名", shortcut: "F2", icon: <Pencil size={14} />, disabled: entry.isDir || many.length > 1, onClick: () => setModal({ kind: "rename", entry }) },
      { label: "分享链接", icon: <Share2 size={14} />, disabled: entry.isDir || many.length > 1, onClick: () => setModal({ kind: "share", entry }) },
      { label: "属性 / 元数据", icon: <Info size={14} />, disabled: entry.isDir || many.length > 1, onClick: () => setModal({ kind: "meta", entry }) },
      { label: "收藏此目录", icon: <Star size={14} />, disabled: !entry.isDir, onClick: () => void toggleFavorite(bucket, entry.key) },
      { divider: true, label: "" },
      { label: "复制 OSS 路径", icon: <Copy size={14} />, onClick: () => void navigator.clipboard.writeText(`oss://${bucket}/${entry.key}`).then(() => toast.push("success", "路径已复制")) },
      {
        label: "删除",
        shortcut: `${modKey}⌫`,
        danger: true,
        icon: <Trash2 size={14} />,
        onClick: () => setModal({ kind: "delete", entries: many }),
      },
    ];
  };

  const moreItems = (): MenuItem[] => [
    { label: "上传文件夹", icon: <FolderUp size={14} />, onClick: () => void pickFolder() },
    { label: "全选", shortcut: `${modKey}A`, icon: <List size={14} />, onClick: () => setSel(sorted.map((entry) => entry.key)) },
    { divider: true, label: "" },
    { label: "复制当前路径", icon: <Copy size={14} />, onClick: () => void copyPath() },
    {
      label: favoriteId ? "取消收藏当前目录" : "收藏当前目录",
      icon: favoriteId ? <StarOff size={14} /> : <Star size={14} />,
      disabled: !bucket,
      onClick: () => void toggleFavorite(bucket, prefix),
    },
    { divider: true, label: "" },
    { label: "刷新", shortcut: `${modKey}R`, icon: <RefreshCw size={14} />, onClick: reload },
    { label: "设置", icon: <Info size={14} />, onClick: () => setModal({ kind: "settings" }) },
  ];

  async function copyPath() {
    const path = `oss://${bucket}/${prefix}`;
    await navigator.clipboard.writeText(path);
    toast.push("success", "路径已复制");
  }

  async function zoomWindow() {
    try {
      const window = getCurrentWindow();
      await window.toggleMaximize();
    } catch {
      /* dragging the titlebar still works if zoom is unavailable */
    }
  }

  // ---------- keyboard ----------

  const actionsRef = useRef<Record<string, () => void>>({});
  actionsRef.current = {
    reload,
    goUp,
    openTab,
    closeTab: () => closeTab(stateRef.current.activeTab),
    selectAll: () => setSel(sorted.map((entry) => entry.key)),
    clear: () => setSel([]),
    paste: () => void doPaste(),
    copy: () => {
      if (stateRef.current.sel.length > 0) {
        setClip({ keys: stateRef.current.sel, mode: "copy", bucket: stateRef.current.bucket });
      }
    },
    cut: () => {
      if (stateRef.current.sel.length > 0) {
        setClip({ keys: stateRef.current.sel, mode: "cut", bucket: stateRef.current.bucket });
      }
    },
    deleteSel: () => {
      const list = sorted.filter((entry) => stateRef.current.sel.includes(entry.key));
      if (list.length > 0) setModal({ kind: "delete", entries: list });
    },
    rename: () => {
      const list = sorted.filter((entry) => stateRef.current.sel.includes(entry.key));
      if (list.length === 1 && !list[0].isDir) setModal({ kind: "rename", entry: list[0] });
    },
    preview: () => {
      const list = sorted.filter((entry) => stateRef.current.sel.includes(entry.key));
      if (list.length === 1 && !list[0].isDir) setPreview(list[0]);
      else if (list.length === 1 && list[0].isDir) navigate(stateRef.current.bucket, list[0].key);
    },
    download: () => {
      const list = sorted.filter((entry) => stateRef.current.sel.includes(entry.key));
      if (list.length > 0) void downloadEntries(list);
    },
    upload: () => void pickFiles(),
    newFolder: () => setModal({ kind: "newFolder" }),
    focusSearch: () => searchRef.current?.focus(),
    nextTab: () => {
      const list = stateRef.current.tabs;
      const index = list.findIndex((tab) => tab.id === stateRef.current.activeTab);
      const next = list[(index + 1) % list.length];
      if (next) activateTab(next.id);
    },
  };

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
      const cmd = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      const actions = actionsRef.current;

      if (cmd && key === "f") {
        event.preventDefault();
        actions.focusSearch?.();
        return;
      }
      if (typing) return;
      if (modal || preview || pendingUpdate) return;

      if (key === "backspace" && !cmd) {
        event.preventDefault();
        goUp();
        return;
      }
      if (cmd && key === "t") {
        event.preventDefault();
        actions.openTab?.();
      } else if (cmd && key === "w") {
        event.preventDefault();
        if (focusTabs.current) {
          actions.closeTab?.();
        } else {
          void getCurrentWindow().close();
        }
      } else if (cmd && key === "r") {
        event.preventDefault();
        actions.refresh?.();
      } else if (cmd && key === "a") {
        event.preventDefault();
        actions.selectAll?.();
      } else if (cmd && key === "c") {
        actions.copy?.();
      } else if (cmd && key === "x") {
        actions.cut?.();
      } else if (cmd && key === "v") {
        actions.paste?.();
      } else if (cmd && (key === "backspace" || key === "delete")) {
        event.preventDefault();
        actions.deleteSel?.();
      } else if (cmd && key === "u") {
        event.preventDefault();
        actions.upload?.();
      } else if (cmd && event.shiftKey && key === "n") {
        event.preventDefault();
        actions.newFolder?.();
      } else if (cmd && (key === "[" || key === "arrowleft")) {
        event.preventDefault();
        actions.clear?.();
        goUp();
      } else if (key === "f2") {
        event.preventDefault();
        actions.rename?.();
      } else if (key === " ") {
        event.preventDefault();
        actions.preview?.();
      } else if (key === "escape") {
        actions.clear?.();
      } else if (event.ctrlKey && key === "tab") {
        event.preventDefault();
        actions.nextTab?.();
      } else if (cmd && /^[1-9]$/.test(key)) {
        const index = Number(key) - 1;
        const tab = stateRef.current.tabs[index];
        if (tab) {
          event.preventDefault();
          activateTab(tab.id);
        }
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modal, preview, pendingUpdate]);

  // mouse side buttons (button 3 = back on macOS mice)
  useEffect(() => {
    const handler = (event: MouseEvent) => {
      if (event.button === 3) {
        event.preventDefault();
        goUp();
      }
    };
    window.addEventListener("mouseup", handler);
    return () => window.removeEventListener("mouseup", handler);
  }, [goUp]);

  // ---------- render helpers ----------

  const crumbs = useMemo(() => {
    const segments = prefix.split("/").filter(Boolean);
    const items: Array<{ label: string; target: string }> = [];
    let acc = "";
    for (const segment of segments) {
      acc += `${segment}/`;
      items.push({ label: segment, target: acc });
    }
    return items;
  }, [prefix]);

  async function handleDragOut(entry: ObjectEntry) {
    if (!entry.isDir) {
      try {
        const path = await api.dragOut(accountId, bucket, entry.key);
        await startDrag({ item: [path], icon: path });
      } catch (error) {
        toast.push("info", `拖拽未开始：${String(error)}`);
      }
    }
  }

  const backdrop = (
    <div className="backdrop">
      <div className="stars" />
      <i className="n1" />
      <i className="n2" />
      <i className="n3" />
    </div>
  );

  if (booting) {
    return (
      <div className="relative flex h-full items-center justify-center">
        {backdrop}
        <div
          data-tauri-drag-region="deep"
          className="drag-region absolute inset-x-0 top-0 z-10 h-[34px]"
          onDoubleClick={() => void zoomWindow()}
        />
        <PulseLoader small />
      </div>
    );
  }

  if (!accountId) {
    return (
      <div className="relative h-full overflow-hidden p-[var(--titlebar-pad)_14px_14px]">
        {backdrop}
        <div
          data-tauri-drag-region="deep"
          className="drag-region absolute inset-x-0 top-0 z-10 h-[34px]"
          onDoubleClick={() => void zoomWindow()}
        />
        <div className="panel relative z-10 h-full overflow-auto">
          <Login
            accounts={accounts}
            onSuccess={async (id) => {
              await refreshAccounts();
              setAccountId(id);
              restoreTabs(id);
            }}
          />
        </div>
      </div>
    );
  }

  const activeTransfers = transfers.filter((task) =>
    ["queued", "running", "paused"].includes(task.status),
  ).length;

  return (
    <div className="relative flex h-full gap-3.5 overflow-hidden p-[var(--titlebar-pad)_14px_14px]">
      {backdrop}
      <div
        data-tauri-drag-region="deep"
        className="drag-region absolute inset-x-0 top-0 z-10 h-[34px]"
        onDoubleClick={() => void zoomWindow()}
      />

      <Sidebar
        version={appInfo.version}
        accounts={accounts}
        account={account}
        onSwitchAccount={(id) => {
          setAccountId(id);
          setSel([]);
          setSearch("");
          setSearchInput("");
          restoreTabs(id);
          const next = { ...settings, lastAccount: id };
          setSettings(next);
          void api.saveSettings(next).catch(() => {});
        }}
        onAddAccount={() => setModal({ kind: "account" })}
        onEditAccount={(id) => setModal({ kind: "account", id })}
        onRemoveAccount={(id) => {
          setAccounts((prev) => prev.filter((item) => item.id !== id));
          void api.removeAccount(id);
          if (id === accountId) {
            const next = accounts.find((item) => item.id !== id);
            if (next) {
              setAccountId(next.id);
              restoreTabs(next.id);
            } else {
              setAccountId("");
            }
          }
        }}
        buckets={buckets}
        bucket={bucket}
        onSelectBucket={(name) => openLocation(name, "")}
        onOpenBucketTab={(name) => openLocation(name, "", true)}
        favorites={favorites}
        onOpenFavorite={(item, newTab) => openLocation(item.bucket, item.prefix, newTab)}
        onToggleFavorite={(name) => void toggleFavorite(name, "")}
        onRemoveFavorite={(id) => {
          setFavorites((prev) => prev.filter((item) => item.id !== id));
          void api.removeFavorite(id);
        }}
        onRenameFavorite={(item) => setModal({ kind: "favRename", item })}
        groups={groups}
        onCreateGroup={() => setModal({ kind: "groupNew" })}
        onRenameGroup={(group) => setModal({ kind: "groupRename", group })}
        onDeleteGroup={(id) => {
          setGroups((prev) => prev.filter((group) => group.id !== id));
          setFavorites((prev) =>
            prev.map((item) => (item.group === id ? { ...item, group: "" } : item)),
          );
          void api.deleteGroup(id).catch((error) => toast.push("error", String(error)));
        }}
        onMoveFavorite={(id, group) => {
          setFavorites((prev) => prev.map((item) => (item.id === id ? { ...item, group } : item)));
          void api
            .setFavoriteGroup(id, group)
            .catch((error) => toast.push("error", String(error)));
        }}
        onRefreshBuckets={() => void loadBuckets(accountId)}
        activeTransfers={activeTransfers}
        onOpenTransfers={() => setShowTransfers((prev) => !prev)}
        onOpenSettings={() => setModal({ kind: "settings" })}
      />

      <main className="panel animate-rise relative flex min-w-0 flex-1 flex-col overflow-hidden">
        <div
          data-tauri-drag-region="deep"
          className="drag-region flex shrink-0 items-center gap-2 px-5 pt-3.5 pb-2"
          onDoubleClick={(event) => {
            if ((event.target as HTMLElement).closest("button")) return;
            void zoomWindow();
          }}
        >
          <button
            onClick={goUp}
            title={`上一级 (退格 / ${modKey}[)`}
            className={cx("icon-btn !h-[26px] !w-[26px]", !prefix && "opacity-35")}
          >
            <ArrowUp size={14} />
          </button>
          <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto text-[12.5px]">
            {bucket ? (
              <>
                <button
                  className="shrink-0 rounded px-1.5 py-0.5 font-semibold hover:bg-[var(--row-hover)]"
                  onClick={() => navigate(bucket, "")}
                >
                  {bucket}
                </button>
                {crumbs.map((crumb) => (
                  <span key={crumb.target} className="flex shrink-0 items-center">
                    <span style={{ color: "var(--muted-2)" }}>/</span>
                    <button
                      className="rounded px-1.5 py-0.5 hover:bg-[var(--row-hover)]"
                      style={{ color: "var(--muted)" }}
                      onClick={() => navigate(bucket, crumb.target)}
                    >
                      {crumb.label}
                    </button>
                  </span>
                ))}
              </>
            ) : (
              <span style={{ color: "var(--muted-2)" }}>未选择桶</span>
            )}
          </div>
          {bucket ? (
            <>
              <button
                onClick={() => void toggleFavorite(bucket, prefix)}
                title={favoriteId ? "取消收藏当前目录" : "收藏当前目录"}
                className="icon-btn !h-[26px] !w-[26px]"
                style={favoriteId ? { color: "var(--accent)" } : undefined}
              >
                <Star size={13} fill={favoriteId ? "var(--accent)" : "none"} />
              </button>
              <button onClick={() => void copyPath()} title="复制当前路径" className="icon-btn !h-[26px] !w-[26px]">
                <Copy size={13} />
              </button>
            </>
          ) : null}
        </div>

        <TabBar
          tabs={tabs}
          activeId={activeTab}
          favorites={favorites}
          onSelect={activateTab}
          onClose={closeTab}
          onCloseOthers={closeOtherTabs}
          onCloseAll={closeAllTabs}
          onNew={openTab}
        />

        <div className="flex shrink-0 flex-wrap items-center gap-1.5 px-5 pt-2.5 pb-2.5">
          <button
            className="btn btn-primary !px-3.5 !py-[7px]"
            disabled={!bucket}
            onClick={() => void pickFiles()}
          >
            <Upload size={13} /> 上传
          </button>
          <button
            className="btn btn-default"
            disabled={!bucket}
            onClick={() => setModal({ kind: "newFolder" })}
          >
            <FolderPlus size={13} /> 新建文件夹
          </button>
          <button
            className="btn btn-default"
            disabled={sel.length === 0}
            onClick={() => void downloadEntries(selectedEntries)}
          >
            <Download size={13} /> 下载
          </button>
          {sel.length > 0 ? (
            <>
              <button
                className="btn btn-danger"
                onClick={() => setModal({ kind: "delete", entries: selectedEntries })}
              >
                <Trash2 size={13} /> 删除
              </button>
              <span
                className="flex items-center gap-1 rounded-[9px] px-2 py-1 text-[11px]"
                style={{ background: "var(--row-active)", color: "var(--text)" }}
              >
                已选 {sel.length}
                <button title="清空选择" onClick={() => setSel([])} style={{ color: "var(--muted)" }}>
                  <X size={11} />
                </button>
              </span>
            </>
          ) : null}
          {clip ? (
            <span
              className="flex items-center gap-1.5 rounded-[9px] py-1 pr-1 pl-2 text-[11px]"
              style={{ background: "var(--row-hover)", border: "1px solid var(--border)" }}
            >
              <ClipboardPaste size={12} style={{ color: "var(--accent)" }} />
              {clip.mode === "cut" ? "待移动" : "已复制"} {clip.keys.length}
              <button
                className="btn !px-2 !py-0.5 !text-[11px]"
                style={{ color: "var(--accent)" }}
                disabled={!bucket}
                onClick={() => void doPaste()}
              >
                粘贴
              </button>
              <button title="清空剪贴板" onClick={() => setClip(null)} style={{ color: "var(--muted)" }}>
                <X size={11} />
              </button>
            </span>
          ) : null}

          <span className="flex-1" />

          <div
            className="flex w-[200px] shrink-0 items-center gap-1.5 rounded-[10px] px-2.5 py-[6px]"
            style={{ background: "var(--row-hover)", border: "1px solid var(--border)" }}
          >
            <button
              title="搜索"
              className="shrink-0"
              style={{ color: search ? "var(--accent)" : "var(--muted-2)" }}
              onClick={commitSearch}
            >
              <Search size={12} />
            </button>
            <input
              ref={searchRef}
              className="min-w-0 flex-1 bg-transparent text-[11.5px] outline-none"
              placeholder="搜索当前目录前缀，回车执行"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  commitSearch();
                } else if (event.key === "Escape") {
                  setSearchInput("");
                  setSearch("");
                }
              }}
            />
            {searchInput ? (
              <button
                onClick={() => {
                  setSearchInput("");
                  setSearch("");
                }}
                style={{ color: "var(--muted-2)" }}
              >
                <X size={11} />
              </button>
            ) : null}
          </div>

          <IconButton
            icon={<RefreshCw size={14} className={loading ? "animate-spin" : undefined} />}
            title={`刷新 (${modKey}R)`}
            onClick={reload}
            className="!h-[28px] !w-[28px]"
          />
          <Segmented
            value={view}
            onChange={setView}
            options={[
              { value: "list", label: <List size={13} />, title: "列表视图" },
              { value: "grid", label: <LayoutGrid size={13} />, title: "网格视图" },
            ]}
          />
          <span className="hidden whitespace-nowrap text-[11px] lg:inline" style={{ color: "var(--muted-2)" }}>
            {sorted.length} 个项目
          </span>
          <IconButton
            icon={<MoreHorizontal size={15} />}
            title="更多"
            className="!h-[28px] !w-[28px]"
            onClick={(event) => {
              const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
              setMenu({ x: rect.right - 220, y: rect.bottom + 4, items: moreItems() });
            }}
          />
        </div>

        <div className="relative flex min-h-0 flex-1">
        <div
          ref={listRef}
          className="relative min-h-0 flex-1 overflow-auto px-3 pb-3"
          onMouseDown={(event) => {
            if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
            // 文件行本身可拖拽出应用，避免与框选抢手势
            if (
              (event.target as HTMLElement).closest(
                'button,a,input,select,textarea,[data-no-marquee],[draggable="true"]',
              )
            )
              return;
            marqueeRef.current = { x: event.clientX, y: event.clientY, active: false };
          }}
          onContextMenu={(event) => {
            event.preventDefault();
            if (event.target === event.currentTarget) {
              setMenu({ x: event.clientX, y: event.clientY, items: moreItems() });
            }
          }}
          onClick={(event) => {
            if (event.target === event.currentTarget) setSel([]);
          }}
        >
          {!bucket ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
              <img
                src={logo}
                alt=""
                draggable={false}
                className="mb-4 h-16 w-16 rounded-[20px] object-cover"
                style={{ boxShadow: "var(--glow)" }}
              />
              <div className="text-[14px] font-semibold">从左侧选择一个桶</div>
              <div className="mt-1.5 text-[11.5px]" style={{ color: "var(--muted-2)" }}>
                双击桶可新开页签，多个桶/目录互不干扰
              </div>
            </div>
          ) : listError ? (
            <EmptyState
              icon={<CloudOff size={22} />}
              title="加载失败"
              desc={listError}
              action={
                <Button variant="default" size="sm" icon={<RefreshCw size={13} />} onClick={reload}>
                  重试
                </Button>
              }
            />
          ) : loading && entries.length === 0 ? (
            <div className="flex flex-col gap-1 p-1">
              {Array.from({ length: 8 }).map((_, index) => (
                <div key={index} className="skeleton h-[36px] rounded-[11px]" />
              ))}
            </div>
          ) : sorted.length === 0 ? (
            <EmptyState
              icon={<FolderUp size={22} />}
              title={search ? "没有匹配的对象" : "这里还是空的"}
              desc={search ? `未找到以 “${search}” 开头的对象` : "拖拽文件到这里，或点击左上角上传"}
              action={
                <Button variant="primary" size="sm" icon={<Upload size={13} />} onClick={() => void pickFiles()}>
                  上传文件
                </Button>
              }
            />
          ) : view === "list" ? (
            <div>
              <div
                className="row-grid sticky top-0 z-10 grid items-center gap-3 px-3 py-[6px] text-[10.5px]"
                style={{
                  gridTemplateColumns: "1fr 92px 132px",
                  background: "color-mix(in srgb, var(--panel-strong) 55%, transparent)",
                  backdropFilter: "blur(12px)",
                  color: "var(--muted-2)",
                }}
              >
                <button className="text-left" onClick={() => toggleSort("name")}>
                  名称 {sort.key === "name" ? (sort.dir === 1 ? "↑" : "↓") : ""}
                </button>
                <button className="text-right" onClick={() => toggleSort("size")}>
                  大小 {sort.key === "size" ? (sort.dir === 1 ? "↑" : "↓") : ""}
                </button>
                <button className="text-right" onClick={() => toggleSort("time")}>
                  修改时间 {sort.key === "time" ? (sort.dir === 1 ? "↑" : "↓") : ""}
                </button>
              </div>

              {sorted.map((entry, index) => {
                const selected = sel.includes(entry.key);
                return (
                  <div
                    key={entry.key}
                    draggable={!entry.isDir}
                    onDragStart={(event) => {
                      if (entry.isDir) return;
                      event.preventDefault();
                      void handleDragOut(entry);
                    }}
                    data-row={entry.key}
                    onClick={(event) => {
                      if (suppressClick.current) return;
                      handleSelect(event, entry, index);
                    }}
                    onDoubleClick={() => openEntry(entry)}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      if (!sel.includes(entry.key)) setSel([entry.key]);
                      setMenu({ x: event.clientX, y: event.clientY, items: contextItems(entry) });
                    }}
                    className={cx(
                      "file-row row-grid grid cursor-default items-center gap-3 px-3 py-[7px] text-[12.5px]",
                      selected && "sel",
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      {entry.isDir ? (
                        <FolderHeart size={15} style={{ color: "var(--cyan)" }} className="shrink-0" />
                      ) : (
                        <span className="shrink-0">{kindIcon(kindOf(entry.name))}</span>
                      )}
                      <span className="truncate" title={entry.key}>
                        {entry.name}
                      </span>
                      {search ? (
                        <span className="truncate text-[10.5px]" style={{ color: "var(--muted-2)" }}>
                          {entry.isDir ? entry.key : parentKey(entry.key)}
                        </span>
                      ) : null}
                    </div>
                    <div className="tabular text-right text-[11.5px]" style={{ color: "var(--muted-2)" }}>
                      {entry.isDir ? "—" : fmtBytes(entry.size)}
                    </div>
                    <div className="tabular text-right text-[11.5px]" style={{ color: "var(--muted-2)" }}>
                      {entry.isDir ? "—" : fmtDate(entry.lastModified)}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="grid gap-2.5 p-1" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(132px, 1fr))" }}>
              {sorted.map((entry, index) => {
                const selected = sel.includes(entry.key);
                const kind = kindOf(entry.name);
                return (
                  <div
                    key={entry.key}
                    draggable={!entry.isDir}
                    onDragStart={(event) => {
                      if (entry.isDir) return;
                      event.preventDefault();
                      void handleDragOut(entry);
                    }}
                    data-row={entry.key}
                    onClick={(event) => {
                      if (suppressClick.current) return;
                      handleSelect(event, entry, index);
                    }}
                    onDoubleClick={() => openEntry(entry)}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      if (!sel.includes(entry.key)) setSel([entry.key]);
                      setMenu({ x: event.clientX, y: event.clientY, items: contextItems(entry) });
                    }}
                    className="group flex cursor-default flex-col overflow-hidden rounded-[14px] transition-transform hover:-translate-y-0.5"
                    style={{
                      border: `1px solid ${selected ? "var(--accent)" : "var(--border)"}`,
                      background: selected ? "var(--row-active)" : "var(--row-hover)",
                    }}
                  >
                    <div className="relative aspect-[4/3] w-full overflow-hidden">
                      {entry.isDir ? (
                        <div
                          className="flex h-full w-full items-center justify-center"
                          style={{ background: "var(--accent-weak)" }}
                        >
                          <FolderHeart size={26} style={{ color: "var(--accent)" }} />
                        </div>
                      ) : settings.thumbnails && kind === "image" ? (
                        <Thumb account={accountId} bucket={bucket} entry={entry} />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center">
                          {kindIcon(kind, 24)}
                        </div>
                      )}
                    </div>
                    <div className="px-2 py-1.5">
                      <div className="truncate text-[11.5px]" title={entry.key}>
                        {entry.name}
                      </div>
                      <div className="text-[10px]" style={{ color: "var(--muted-2)" }}>
                        {entry.isDir ? "目录" : fmtBytes(entry.size)}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {truncated && !loading ? (
            <div className="flex justify-center p-4">
              <Button variant="default" size="sm" onClick={() => void loadMore()}>
                加载更多
              </Button>
            </div>
          ) : null}
        </div>
        {loading && entries.length > 0 ? (
          <div className="loading-veil">
            <PulseLoader />
          </div>
        ) : null}
        </div>

        <Transfers
          open={showTransfers}
          tasks={transfers}
          onClose={() => setShowTransfers(false)}
          onPause={(id) => {
            setTransfers((prev) => prev.map((task) => (task.id === id ? { ...task, status: "paused" } : task)));
            void api.pause(id);
          }}
          onResume={(id) => {
            setTransfers((prev) => prev.map((task) => (task.id === id ? { ...task, status: "queued" } : task)));
            void api.resume(id);
          }}
          onCancel={(id) => {
            setTransfers((prev) => prev.map((task) => (task.id === id ? { ...task, status: "canceled" } : task)));
            void api.cancel(id);
          }}
          onRemove={(id) => {
            setTransfers((prev) => prev.filter((task) => task.id !== id));
            void api.remove(id);
          }}
          onClear={() => {
            setTransfers((prev) => prev.filter((task) => !["done", "failed", "canceled"].includes(task.status)));
            void api.clearFinished();
          }}
          onReveal={(path) => void api.reveal(path)}
        />
      </main>

      {dragOver ? (
        <div
          className="pointer-events-none fixed inset-0 z-[75] flex items-center justify-center"
          style={{ background: "color-mix(in srgb, var(--pv-bg) 82%, transparent)", backdropFilter: "blur(3px)" }}
        >
          <div
            className="flex flex-col items-center gap-2 rounded-2xl px-10 py-8"
            style={{ border: "2px dashed var(--accent)", background: "var(--panel-strong)" }}
          >
            <Upload size={26} style={{ color: "var(--accent)" }} />
            <div className="text-[14px] font-medium">松开上传到 {bucket}</div>
            <div className="text-[11.5px]" style={{ color: "var(--muted-2)" }}>
              {prefix || "根目录"}
            </div>
          </div>
        </div>
      ) : null}

      {marquee ? (
        <div
          className="pointer-events-none fixed z-[70] rounded-[6px]"
          style={{
            left: marquee.left,
            top: marquee.top,
            width: marquee.width,
            height: marquee.height,
            border: "1px solid var(--accent)",
            background: "color-mix(in srgb, var(--accent) 14%, transparent)",
          }}
        />
      ) : null}

      {menu ? <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} /> : null}

      {preview ? (
        <Preview
          account={accountId}
          bucket={bucket}
          entry={preview}
          onClose={() => setPreview(null)}
          onDownload={(entry) => {
            setPreview(null);
            void downloadEntries([entry]);
          }}
        />
      ) : null}

      {modal?.kind === "newFolder" ? (
        <PromptDialog
          title="新建文件夹"
          subtitle={`${bucket}/${prefix}`}
          label="文件夹名称"
          placeholder="assets"
          confirmText="创建"
          onClose={() => setModal(null)}
          onSubmit={async (name) => {
            await api.createFolder(accountId, bucket, `${prefix}${name.trim()}/`);
            toast.push("success", "文件夹已创建");
            reload();
          }}
        />
      ) : null}

      {modal?.kind === "favRename" ? (
        <PromptDialog
          title="重命名收藏"
          subtitle={`oss://${modal.item.bucket}/${modal.item.prefix}`}
          label="显示名称"
          initial={modal.item.label}
          confirmText="保存"
          onClose={() => setModal(null)}
          onSubmit={async (label) => {
            await api.renameFavorite(modal.item.id, label);
            setFavorites((prev) =>
              prev.map((item) => (item.id === modal.item.id ? { ...item, label: label.trim() } : item)),
            );
            toast.push("success", "已重命名收藏");
          }}
        />
      ) : null}

      {modal?.kind === "groupNew" ? (
        <PromptDialog
          title="新建收藏分组"
          subtitle="用来区分生产桶、测试桶之类的收藏"
          label="分组名称"
          initial=""
          confirmText="创建"
          onClose={() => setModal(null)}
          onSubmit={async (label) => {
            const created = await api.createGroup(label);
            setGroups((prev) => [...prev, created]);
            toast.push("success", "分组已创建");
          }}
        />
      ) : null}

      {modal?.kind === "groupRename" ? (
        <PromptDialog
          title="重命名分组"
          subtitle={`${groups.find((group) => group.id === modal.group.id)?.label ?? modal.group.label}`}
          label="分组名称"
          initial={modal.group.label}
          confirmText="保存"
          onClose={() => setModal(null)}
          onSubmit={async (label) => {
            await api.renameGroup(modal.group.id, label);
            setGroups((prev) =>
              prev.map((group) =>
                group.id === modal.group.id ? { ...group, label: label.trim() } : group,
              ),
            );
            toast.push("success", "分组已重命名");
          }}
        />
      ) : null}

      {modal?.kind === "rename" ? (
        <PromptDialog
          title="重命名"
          subtitle={modal.entry.key}
          label="新名称"
          initial={modal.entry.name}
          confirmText="重命名"
          onClose={() => setModal(null)}
          onSubmit={async (name) => {
            await api.rename(accountId, bucket, modal.entry.key, name);
            toast.push("success", "已重命名");
            reload();
          }}
        />
      ) : null}

      {pendingUpdate ? (
        <ConfirmDialog
          title="发现新版本"
          message={
            <>
              新版本 v{pendingUpdate.version} 已发布。现在下载并安装吗？安装完成后应用会自动重启。
            </>
          }
          confirmText="下载并安装"
          confirmVariant="primary"
          onClose={() => setPendingUpdate(null)}
          onConfirm={() => installUpdate(pendingUpdate)}
        />
      ) : null}

      {modal?.kind === "delete" ? (
        <ConfirmDialog
          title="删除对象"
          message={
            <>
              将删除 {modal.entries.length} 个对象，不可撤销。
              {modal.entries.some((entry) => entry.isDir) ? "（目录仅删除其下的空标记对象）" : ""}
            </>
          }
          confirmText="删除"
          onClose={() => setModal(null)}
          onConfirm={async () => {
            const settle = toast.busy(`正在删除 ${modal.entries.length} 个对象…`);
            try {
              await api.deleteObjects(
                accountId,
                bucket,
                modal.entries.map((entry) => entry.key),
              );
              setSel([]);
              settle({ kind: "success", text: "已删除" });
              reload();
            } catch (error) {
              settle({ kind: "error", text: String(error) });
              throw error;
            }
          }}
        />
      ) : null}

      {modal?.kind === "share" ? (
        <ShareDialog account={accountId} bucket={bucket} entry={modal.entry} onClose={() => setModal(null)} />
      ) : null}

      {modal?.kind === "meta" ? (
        <MetaDialog account={accountId} bucket={bucket} entry={modal.entry} onClose={() => setModal(null)} />
      ) : null}

      {modal?.kind === "move" ? (
        <MoveDialog
          account={accountId}
          buckets={buckets}
          sourceBucket={bucket}
          entries={modal.entries}
          onClose={() => setModal(null)}
          onDone={() => {
            setSel([]);
            reload();
          }}
        />
      ) : null}

      {modal?.kind === "settings" ? (
        <SettingsDialog
          settings={settings}
          accounts={accounts}
          favorites={favorites}
          version={appInfo.version}
          dataDir={appInfo.dataDir}
          onClose={() => setModal(null)}
          onSave={async (next) => {
            await api.saveSettings(next);
            setSettings(next);
          }}
          onEditAccount={(id) => setModal({ kind: "account", id })}
          onRemoveAccount={(id) => {
            setAccounts((prev) => prev.filter((item) => item.id !== id));
            void api.removeAccount(id);
            if (id === accountId) {
              const next = accounts.find((item) => item.id !== id);
              if (next) {
                setAccountId(next.id);
                restoreTabs(next.id);
              } else {
                setAccountId("");
              }
            }
          }}
        />
      ) : null}

      {modal?.kind === "account" ? (
        <AccountDialog
          account={accounts.find((item) => item.id === modal.id) ?? null}
          onClose={() => setModal(null)}
          onSaved={async (id) => {
            await refreshAccounts();
            if (id !== accountId) {
              setAccountId(id);
              restoreTabs(id);
            }
            void loadBuckets(id);
          }}
        />
      ) : null}
    </div>
  );
}
