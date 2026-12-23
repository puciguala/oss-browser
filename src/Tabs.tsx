import { useState } from "react";
import { Boxes, CircleX, Folder, ListX, Plus, X } from "lucide-react";
import type { Favorite } from "./lib/types";
import { ContextMenu, cx } from "./ui";
import { modKey } from "./lib/platform";

export interface TabLocation {
  id: string;
  bucket: string;
  prefix: string;
}

export function tabTitle(tab: TabLocation, favorites: Favorite[] = []) {
  if (!tab.bucket) return "新页签";
  const trimmed = tab.prefix.replace(/\/$/, "");
  // 当前目录正好是某个收藏时，用收藏的（可能被重命名过的）名称当标题
  const favorite = favorites.find(
    (item) => item.bucket === tab.bucket && item.prefix.replace(/\/$/, "") === trimmed,
  );
  if (favorite) return favorite.label;
  if (!trimmed) return tab.bucket;
  return trimmed.slice(trimmed.lastIndexOf("/") + 1) || tab.bucket;
}

export function TabBar({
  tabs,
  activeId,
  favorites,
  onSelect,
  onClose,
  onCloseOthers,
  onCloseAll,
  onNew,
}: {
  tabs: TabLocation[];
  favorites: Favorite[];
  activeId: string;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onCloseOthers: (id: string) => void;
  onCloseAll: () => void;
  onNew: () => void;
}) {
  const [menu, setMenu] = useState<{ x: number; y: number; tabId: string } | null>(null);

  return (
    <div
      data-tabbar
      className="flex shrink-0 items-center gap-1.5 overflow-x-auto px-5 pb-2"
      style={{ borderBottom: "1px solid var(--border)" }}
    >
      {tabs.map((tab) => {
        const active = tab.id === activeId;
        return (
          <div
            key={tab.id}
            onClick={() => onSelect(tab.id)}
            onAuxClick={(event) => {
              if (event.button === 1) onClose(tab.id);
            }}
            onContextMenu={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setMenu({ x: event.clientX, y: event.clientY, tabId: tab.id });
            }}
            className={cx(
              "group relative flex shrink-0 cursor-pointer items-center gap-1.5 rounded-t-[10px] px-3 py-[5px] text-[11.5px] transition-all",
            )}
            style={
              active
                ? { background: "var(--row-active)", color: "var(--text)", fontWeight: 600 }
                : { background: "var(--row-hover)", color: "var(--muted)" }
            }
          >
            {tab.bucket ? (
              tab.prefix ? (
                <Folder size={11} style={{ color: "var(--cyan)" }} className="shrink-0" />
              ) : (
                <Boxes size={11} style={{ color: "var(--accent)" }} className="shrink-0" />
              )
            ) : (
              <span
                className="h-3 w-3 shrink-0 rounded-[4px]"
                style={{ background: "var(--grad)", opacity: 0.7 }}
              />
            )}
            <span className="max-w-[150px] truncate">{tabTitle(tab, favorites)}</span>
            {tab.prefix ? (
              <span
                className="max-w-[110px] truncate text-[10px]"
                style={{ color: "var(--muted-2)" }}
              >
                {tab.bucket}
              </span>
            ) : null}
            <button
              onClick={(event) => {
                event.stopPropagation();
                onClose(tab.id);
              }}
              className="ml-0.5 flex h-3.5 w-3.5 items-center justify-center rounded transition-colors"
              style={{ color: "var(--muted-2)" }}
              title={`关闭页签 (${modKey}W)`}
            >
              <X size={11} />
            </button>
            {active ? (
              <span
                className="absolute inset-x-0 -bottom-px h-[2px]"
                style={{ background: "var(--grad)" }}
              />
            ) : null}
          </div>
        );
      })}
      <button
        onClick={onNew}
        title={`新页签 (${modKey}T)`}
        className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[9px] transition-transform hover:rotate-90"
        style={{ color: "var(--muted)" }}
      >
        <Plus size={15} />
      </button>
      {menu ? (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            {
              label: "关闭当前页签",
              icon: <X size={13} />,
              onClick: () => onClose(menu.tabId),
            },
            {
              label: "关闭其他页签",
              icon: <ListX size={13} />,
              disabled: tabs.length <= 1,
              onClick: () => onCloseOthers(menu.tabId),
            },
            { divider: true, label: "" },
            {
              label: "关闭所有页签",
              icon: <CircleX size={13} />,
              onClick: onCloseAll,
            },
          ]}
        />
      ) : null}
    </div>
  );
}
