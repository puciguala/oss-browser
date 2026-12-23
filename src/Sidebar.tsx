import { useEffect, useRef, useState } from "react";
import {
  ArrowDownUp,
  Boxes,
  ChevronDown,
  Copy,
  FolderHeart,
  KeyRound,
  Pencil,
  Search,
  Star,
  StarOff,
  Trash2,
  UserPlus,
  X,
} from "lucide-react";
import type { AccountMeta, BucketInfo, Favorite, FavoriteGroup } from "./lib/types";
import logo from "./assets/logo.png";
import { ContextMenu, cx } from "./ui";
import type { MenuItem } from "./ui";
import { fmtDate } from "./lib/format";

const bucketHue = (name: string) => {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) hash = (hash * 31 + name.charCodeAt(i)) % 360;
  return `hsl(${hash} 72% 62%)`;
};

export function Sidebar({
  version,
  accounts,
  account,
  onSwitchAccount,
  onAddAccount,
  onEditAccount,
  onRemoveAccount,
  buckets,
  bucket,
  onSelectBucket,
  onOpenBucketTab,
  favorites,
  onOpenFavorite,
  onToggleFavorite,
  onRemoveFavorite,
  onRenameFavorite,
  groups,
  onCreateGroup,
  onRenameGroup,
  onDeleteGroup,
  onMoveFavorite,
  onRefreshBuckets,
  activeTransfers,
  onOpenTransfers,
  onOpenSettings,
}: {
  version: string;
  accounts: AccountMeta[];
  account: AccountMeta | null;
  onSwitchAccount: (id: string) => void;
  onAddAccount: () => void;
  onEditAccount: (id: string) => void;
  onRemoveAccount: (id: string) => void;
  buckets: BucketInfo[];
  bucket: string;
  onSelectBucket: (name: string) => void;
  onOpenBucketTab: (name: string) => void;
  favorites: Favorite[];
  onOpenFavorite: (favorite: Favorite, newTab?: boolean) => void;
  onToggleFavorite: (bucketName: string) => void;
  onRemoveFavorite: (id: string) => void;
  onRenameFavorite: (item: Favorite) => void;
  groups: FavoriteGroup[];
  onCreateGroup: () => void;
  onRenameGroup: (group: FavoriteGroup) => void;
  onDeleteGroup: (id: string) => void;
  onMoveFavorite: (id: string, group: string) => void;
  onRefreshBuckets: () => void;
  activeTransfers: number;
  onOpenTransfers: () => void;
  onOpenSettings: () => void;
}) {
  const [mode, setMode] = useState<"buckets" | "favorites">("buckets");
  const [filter, setFilter] = useState("");
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [accountMenu, setAccountMenu] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropGroup, setDropGroup] = useState<string | null>(null);
  const dragRef = useRef<{ id: string; startX: number; startY: number; active: boolean } | null>(null);
  const dropRef = useRef<string | null>(null);
  const suppressClick = useRef(false);
  const onMoveRef = useRef(onMoveFavorite);
  onMoveRef.current = onMoveFavorite;
  const accountRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const move = (event: MouseEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      if (!drag.active) {
        if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 6) return;
        drag.active = true;
        setDragId(drag.id);
      }
      const target = document
        .elementFromPoint(event.clientX, event.clientY)
        ?.closest("[data-group-drop]") as HTMLElement | null;
      const group = target ? (target.dataset.groupDrop ?? "") : null;
      dropRef.current = group;
      setDropGroup(group);
    };
    const up = () => {
      const drag = dragRef.current;
      dragRef.current = null;
      if (drag?.active) {
        const group = dropRef.current;
        if (group !== null) onMoveRef.current(drag.id, group);
        suppressClick.current = true;
      }
      dropRef.current = null;
      setDragId(null);
      setDropGroup(null);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    return () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
  }, []);

  useEffect(() => {
    if (!accountMenu) return;
    const close = (event: MouseEvent) => {
      if (!accountRef.current?.contains(event.target as Node)) setAccountMenu(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [accountMenu]);

  const favoriteBucket = (name: string) =>
    favorites.find((item) => item.bucket === name && !item.prefix);

  const filtered = buckets.filter((item) =>
    filter ? item.name.toLowerCase().includes(filter.toLowerCase()) : true,
  );

  const shownFavorites = favorites.filter((item) =>
    filter
      ? `${item.label} ${item.bucket} ${item.prefix}`.toLowerCase().includes(filter.toLowerCase())
      : true,
  );

  const ungrouped = shownFavorites.filter(
    (item) => !item.group || !groups.some((group) => group.id === item.group),
  );

  const renderFavorite = (item: Favorite) => (
    <div
      key={item.id}
      data-favorite={item.id}
      onMouseDown={(event) => {
        if (event.button !== 0) return;
        dragRef.current = {
          id: item.id,
          startX: event.clientX,
          startY: event.clientY,
          active: false,
        };
      }}
      onClick={() => {
        if (suppressClick.current) {
          suppressClick.current = false;
          return;
        }
        onOpenFavorite(item);
      }}
      onDoubleClick={() => onOpenFavorite(item, true)}
      onContextMenu={(event) => {
        event.preventDefault();
        setMenu({ x: event.clientX, y: event.clientY, items: favoriteMenu(item) });
      }}
      className={cx(
        "group flex cursor-pointer items-center gap-2 rounded-[9px] px-2.5 py-[6px] transition-colors hover:bg-[var(--row-hover)]",
        dragId === item.id && "opacity-50",
      )}
    >
      {item.prefix ? (
        <FolderHeart size={13} style={{ color: "var(--pink)" }} className="shrink-0" />
      ) : (
        <Boxes size={13} style={{ color: "var(--accent)" }} className="shrink-0" />
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[11.5px]">{item.label}</span>
        <span className="block truncate text-[9.5px]" style={{ color: "var(--muted-2)" }}>
          {item.bucket}
          {item.prefix ? `/${item.prefix.replace(/\/$/, "")}` : ""}
        </span>
      </span>
      <span
        className="shrink-0 rounded px-1 py-px text-[9px]"
        style={{ background: "var(--row-active)", color: "var(--muted)" }}
      >
        {item.prefix ? "目录" : "桶"}
      </span>
    </div>
  );

  const groupRow = (label: string, count: number, groupId: string, items?: MenuItem[]) => (
    <div
      key={`group-${groupId}`}
      onContextMenu={(event) => {
        if (!items) return;
        event.preventDefault();
        setMenu({ x: event.clientX, y: event.clientY, items });
      }}
      className={cx(
        "mt-1.5 flex items-center gap-1.5 rounded-[8px] px-2.5 py-[4px] text-[10px] font-semibold uppercase tracking-wide",
        items && "cursor-context-menu",
      )}
      style={{
        color: "var(--muted-2)",
        background: dropGroup === groupId ? "var(--accent-weak)" : undefined,
        outline: dropGroup === groupId ? "1px dashed var(--accent)" : undefined,
      }}
    >
      <span className="truncate">{label}</span>
      <span className="tabular">{count}</span>
    </div>
  );

  // 落点标记：指针拖拽时用 elementFromPoint 判定落在哪个分组上
  const groupDrop = (groupId: string) => ({ "data-group-drop": groupId });

  const bucketMenu = (name: string): MenuItem[] => [
    { label: "打开", icon: <Boxes size={14} />, onClick: () => onSelectBucket(name) },
    { label: "在新页签打开", icon: <ArrowDownUp size={14} />, onClick: () => onOpenBucketTab(name) },
    {
      label: favoriteBucket(name) ? "取消收藏" : "收藏桶",
      icon: favoriteBucket(name) ? <StarOff size={14} /> : <Star size={14} />,
      onClick: () => onToggleFavorite(name),
    },
    { divider: true, label: "" },
    {
      label: "复制桶名",
      icon: <Copy size={14} />,
      onClick: () => void navigator.clipboard.writeText(name),
    },
    {
      label: "复制 OSS 路径",
      icon: <Copy size={14} />,
      onClick: () => void navigator.clipboard.writeText(`oss://${name}/`),
    },
    { label: "刷新桶列表", icon: <ArrowDownUp size={14} />, onClick: onRefreshBuckets },
  ];

  const favoriteMenu = (item: Favorite): MenuItem[] => [
    { label: "打开", icon: <Boxes size={14} />, onClick: () => onOpenFavorite(item) },
    {
      label: "在新页签打开",
      icon: <ArrowDownUp size={14} />,
      onClick: () => onOpenFavorite({ ...item, id: `${item.id}:new` }),
    },
    { divider: true, label: "" },
    {
      label: "重命名",
      icon: <Pencil size={14} />,
      onClick: () => onRenameFavorite(item),
    },
    ...(item.group
      ? [
          {
            label: "移出分组",
            icon: <FolderHeart size={14} />,
            onClick: () => onMoveFavorite(item.id, ""),
          } satisfies MenuItem,
        ]
      : []),
    {
      label: "复制 OSS 路径",
      icon: <Copy size={14} />,
      onClick: () => void navigator.clipboard.writeText(`oss://${item.bucket}/${item.prefix}`),
    },
    {
      label: "取消收藏",
      danger: true,
      icon: <StarOff size={14} />,
      onClick: () => onRemoveFavorite(item.id),
    },
  ];

  useEffect(() => {
    if (!accountMenu) return;
    const onDown = (event: MouseEvent) => {
      if (!accountRef.current?.contains(event.target as Node)) setAccountMenu(false);
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [accountMenu]);

  return (
    <aside
      className="panel relative z-20 flex h-full w-[236px] shrink-0 flex-col overflow-hidden px-3 pt-[var(--sidebar-pad)] pb-2.5"
      onContextMenu={(event) => event.preventDefault()}
    >
      <div
        data-tauri-drag-region="deep"
        className="drag-region absolute inset-x-0 top-0 h-[34px]"
      />

      <div data-tauri-drag-region="deep" className="drag-region flex items-center gap-2.5 px-2 pb-3">
        <img
          src={logo}
          alt="OSS Browser"
          className="h-7 w-7 rounded-[9px] object-cover"
          style={{ boxShadow: "0 0 16px var(--glow)" }}
          draggable={false}
        />
        <span className="text-[13.5px] font-semibold tracking-tight">OSS Browser</span>
        <span className="ml-auto text-[10.5px]" style={{ color: "var(--muted-2)" }}>
          v{version}
        </span>
      </div>

      <div className="relative" ref={accountRef}>
        <button
          onClick={() => setAccountMenu((prev) => !prev)}
          className="flex w-full items-center gap-2.5 rounded-[13px] px-2.5 py-2 text-left transition-colors"
          style={{ background: "var(--row-hover)", border: "1px solid var(--border)" }}
        >
          <span
            className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white"
            style={{ background: "var(--grad)" }}
          >
            {(account?.label || account?.id || "?").slice(0, 2).toUpperCase()}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[11.5px] font-semibold">
              {account?.label || account?.id || "请登录"}
            </span>
            <span className="block truncate text-[10px]" style={{ color: "var(--muted-2)" }}>
              {account?.region ?? ""}
            </span>
          </span>
          <ChevronDown size={13} style={{ color: "var(--muted-2)" }} />
        </button>

        {accountMenu ? (
          <div
            className="glass-strong animate-pop absolute top-[calc(100%+6px)] left-0 z-40 w-full overflow-hidden rounded-xl p-1.5"
            style={{ boxShadow: "var(--shadow)" }}
          >
            {accounts.map((item) => (
              <button
                key={item.id}
                className="menu-item"
                onClick={() => {
                  onSwitchAccount(item.id);
                  setAccountMenu(false);
                }}
              >
                <span
                  className="flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-bold text-white"
                  style={{ background: item.id === account?.id ? "var(--grad)" : "var(--muted-2)" }}
                >
                  {(item.label || item.id).slice(0, 1).toUpperCase()}
                </span>
                <span className="flex-1 truncate">{item.label || item.id}</span>
                {item.id === account?.id ? (
                  <span className="text-[10px]" style={{ color: "var(--accent)" }}>
                    当前
                  </span>
                ) : null}
              </button>
            ))}
            <div className="my-1" style={{ borderTop: "1px solid var(--border)" }} />
            <button className="menu-item" onClick={() => { setAccountMenu(false); onAddAccount(); }}>
              <UserPlus size={14} /> 新增账号
            </button>
            <button
              className="menu-item"
              disabled={!account}
              onClick={() => {
                setAccountMenu(false);
                if (account) onEditAccount(account.id);
              }}
            >
              <KeyRound size={14} /> 重命名 / 更新 AK
            </button>
            <button
              className="menu-item danger"
              disabled={!account}
              onClick={() => {
                setAccountMenu(false);
                if (account) onRemoveAccount(account.id);
              }}
            >
              <Trash2 size={14} /> 移除账号
            </button>
          </div>
        ) : null}
      </div>

      <div className="mt-3 flex items-center gap-1 px-1.5">
        <div className="flex gap-0.5 rounded-[9px] p-0.5" style={{ border: "1px solid var(--border)" }}>
          {(
            [
              ["buckets", `桶 ${buckets.length}`],
              ["favorites", `收藏 ${favorites.length}`],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              onClick={() => setMode(value)}
              className="h-[24px] rounded-[7px] px-2 text-[11px] transition-colors"
              style={
                mode === value
                  ? { background: "var(--row-active)", color: "var(--text)" }
                  : { color: "var(--muted-2)" }
              }
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div
        className="mt-2 mb-1.5 flex items-center gap-1.5 rounded-[10px] px-2.5 py-[6px]"
        style={{ background: "var(--row-hover)", border: "1px solid var(--border)" }}
      >
        <Search size={12} style={{ color: "var(--muted-2)" }} />
        <input
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder={mode === "buckets" ? "筛选桶" : "筛选收藏"}
          className="min-w-0 flex-1 bg-transparent text-[11.5px] outline-none"
        />
        {filter ? (
          <button onClick={() => setFilter("")} style={{ color: "var(--muted-2)" }}>
            <X size={12} />
          </button>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-0.5">
        {mode === "buckets" ? (
          filtered.length === 0 ? (
            <div className="px-2 py-6 text-center text-[11.5px]" style={{ color: "var(--muted-2)" }}>
              {filter ? "没有匹配的桶" : "还没有存储桶"}
            </div>
          ) : (
            filtered.map((item) => {
              const favorited = Boolean(favoriteBucket(item.name));
              const active = item.name === bucket;
              return (
                <div
                  key={item.name}
                  onClick={() => onSelectBucket(item.name)}
                  onDoubleClick={() => onOpenBucketTab(item.name)}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    setMenu({ x: event.clientX, y: event.clientY, items: bucketMenu(item.name) });
                  }}
                  className={cx(
                    "group flex cursor-pointer items-center gap-2 rounded-[9px] px-2.5 py-[6px] text-[11.8px] transition-all",
                  )}
                  style={
                    active
                      ? {
                          background: "var(--row-active)",
                          fontWeight: 600,
                          boxShadow: "inset 2px 0 0 var(--accent)",
                        }
                      : undefined
                  }
                >
                  <span
                    className="h-[7px] w-[7px] shrink-0 rounded-full"
                    style={{ background: bucketHue(item.name) }}
                  />
                  <span className="min-w-0 flex-1 truncate" style={{ color: active ? "var(--text)" : "var(--muted)" }}>
                    {item.name}
                  </span>
                  <button
                    title={favorited ? "取消收藏" : "收藏桶"}
                    onClick={(event) => {
                      event.stopPropagation();
                      onToggleFavorite(item.name);
                    }}
                    className={cx(
                      "shrink-0 transition-opacity",
                      !favorited && "opacity-0 group-hover:opacity-100",
                    )}
                    style={{ color: favorited ? "var(--accent)" : "var(--muted-2)" }}
                  >
                    <Star size={13} fill={favorited ? "var(--accent)" : "none"} />
                  </button>
                </div>
              );
            })
          )
        ) : shownFavorites.length === 0 && groups.length === 0 ? (
          <div className="px-2 py-6 text-center text-[11.5px] leading-relaxed" style={{ color: "var(--muted-2)" }}>
            {filter ? "没有匹配的收藏" : "点桶右侧的星标，或目录工具栏的星标"}
          </div>
        ) : (
          <>
            {groups.length > 0 ? (
              <div {...groupDrop("")}>
                {groupRow("未分组", ungrouped.length, "")}
                {ungrouped.length === 0 ? (
                  <div className="px-2.5 pb-1.5 text-[10px]" style={{ color: "var(--muted-2)" }}>
                    把收藏拖到这里
                  </div>
                ) : (
                  ungrouped.map(renderFavorite)
                )}
              </div>
            ) : (
              ungrouped.map(renderFavorite)
            )}
            {groups.map((group) => {
              const items = shownFavorites.filter((item) => item.group === group.id);
              if (filter && items.length === 0) return null;
              return (
                <div key={group.id} {...groupDrop(group.id)}>
                  {groupRow(group.label, items.length, group.id, [
                    { label: "重命名分组", icon: <Pencil size={14} />, onClick: () => onRenameGroup(group) },
                    { label: "删除分组", danger: true, icon: <Trash2 size={14} />, onClick: () => onDeleteGroup(group.id) },
                  ])}
                  {items.length === 0 ? (
                    <div className="px-2.5 pb-1.5 text-[10px]" style={{ color: "var(--muted-2)" }}>
                      把收藏拖到这里
                    </div>
                  ) : (
                    items.map(renderFavorite)
                  )}
                </div>
              );
            })}
          </>
        )}
        {!filter ? (
          <button
            onClick={onCreateGroup}
            className="mt-1 flex w-full items-center gap-1.5 rounded-[9px] px-2.5 py-[6px] text-left text-[11px] transition-colors hover:bg-[var(--row-hover)]"
            style={{ color: "var(--muted)" }}
          >
            <FolderHeart size={12} /> 新建分组
          </button>
        ) : null}
      </div>

      <div className="mt-1.5 shrink-0 border-t pt-2" style={{ borderColor: "var(--border)" }}>
        <div className="flex gap-1.5">
          <button
            onClick={onOpenTransfers}
            className="relative flex-1 rounded-[9px] py-[7px] text-[11.5px] transition-colors hover:bg-[var(--row-hover)]"
            style={{ color: "var(--muted)" }}
          >
            传输任务
            {activeTransfers > 0 ? (
              <span
                className="ml-1.5 inline-flex h-[15px] min-w-[15px] items-center justify-center rounded-full px-1 text-[9.5px] font-semibold"
                style={{ background: "var(--accent)", color: "#fff" }}
              >
                {activeTransfers}
              </span>
            ) : null}
          </button>
          <button
            onClick={onOpenSettings}
            className="flex-1 rounded-[9px] py-[7px] text-[11.5px] transition-colors hover:bg-[var(--row-hover)]"
            style={{ color: "var(--muted)" }}
          >
            设置
          </button>
        </div>
        <div className="mt-1.5 text-center text-[9.5px]" style={{ color: "var(--muted-2)" }}>
          最后登录 {account ? fmtDate(account.lastUsed) : "—"}
        </div>
      </div>

      {menu ? (
        <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />
      ) : null}
    </aside>
  );
}
