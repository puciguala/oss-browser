import { useMemo, useState } from "react";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  CircleAlert,
  CircleCheck,
  FolderSearch,
  Pause,
  Play,
  Trash2,
  X,
} from "lucide-react";
import type { TransferTask } from "./lib/types";
import { Button, IconButton, ProgressBar, cx } from "./ui";
import { fmtBytes, fmtSpeed } from "./lib/format";
import { isWindows } from "./lib/platform";

const STATUS_TEXT: Record<TransferTask["status"], string> = {
  queued: "排队中",
  running: "传输中",
  paused: "已暂停",
  done: "已完成",
  failed: "失败",
  canceled: "已取消",
};

function TaskRow({
  task,
  onPause,
  onResume,
  onCancel,
  onRemove,
  onReveal,
}: {
  task: TransferTask;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onCancel: (id: string) => void;
  onRemove: (id: string) => void;
  onReveal: (path: string) => void;
}) {
  const active = task.status === "running" || task.status === "queued";
  const paused = task.status === "paused";
  const finished = task.status === "done" || task.status === "failed" || task.status === "canceled";
  const percent = task.size > 0 ? Math.min(100, (task.transferred / task.size) * 100) : 0;

  return (
    <div
      className="group rounded-xl px-2.5 py-2 transition-colors hover:bg-[var(--row-hover)]"
      style={{ border: "1px solid var(--border)" }}
    >
      <div className="flex items-center gap-2">
        <span
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
          style={{
            background: "var(--accent-weak)",
            color: task.kind === "upload" ? "var(--accent-strong)" : "var(--muted)",
          }}
        >
          {task.kind === "upload" ? <ArrowUpFromLine size={14} /> : <ArrowDownToLine size={14} />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[12.5px] font-medium" title={task.key}>
            {task.name}
          </div>
          <div className="flex items-center gap-1.5 text-[10.5px]" style={{ color: "var(--muted)" }}>
            <span>{task.bucket}</span>
            {finished ? (
              <>
                <span>·</span>
                <span
                  style={{
                    color:
                      task.status === "done"
                        ? "var(--ok)"
                        : task.status === "failed"
                          ? "var(--danger)"
                          : "var(--muted)",
                  }}
                >
                  {STATUS_TEXT[task.status]}
                </span>
              </>
            ) : null}
            {task.error ? (
              <span className="truncate" style={{ color: "var(--danger)" }}>
                · {task.error}
              </span>
            ) : null}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {active ? (
            <IconButton icon={<Pause size={13} />} title="暂停" onClick={() => onPause(task.id)} />
          ) : null}
          {paused ? (
            <IconButton icon={<Play size={13} />} title="继续" onClick={() => onResume(task.id)} />
          ) : null}
          {!finished ? (
            <IconButton icon={<X size={13} />} title="取消" onClick={() => onCancel(task.id)} />
          ) : (
            <>
              {task.status === "done" && task.kind === "download" ? (
                <IconButton
                  icon={<FolderSearch size={13} />}
                  title={isWindows ? "在文件资源管理器中显示" : "在 Finder 中显示"}
                  onClick={() => onReveal(task.localPath)}
                />
              ) : null}
              <IconButton
                icon={
                  task.status === "done" ? (
                    <CircleCheck size={13} style={{ color: "var(--ok)" }} />
                  ) : task.status === "failed" ? (
                    <CircleAlert size={13} style={{ color: "var(--danger)" }} />
                  ) : (
                    <Trash2 size={13} />
                  )
                }
                title={task.status === "done" ? "移除记录" : "移除"}
                onClick={() => onRemove(task.id)}
              />
            </>
          )}
        </div>
      </div>

      {!finished ? (
        <div className="mt-2 flex items-center gap-2">
          <ProgressBar value={task.transferred} total={task.size} className="flex-1" />
          <span className="tabular w-[86px] shrink-0 text-right text-[10.5px]" style={{ color: "var(--muted)" }}>
            {percent.toFixed(0)}% · {fmtSpeed(task.speed)}
          </span>
        </div>
      ) : (
        <div className="mt-1.5 text-[10.5px]" style={{ color: "var(--muted)" }}>
          {fmtBytes(task.size)} · {fmtBytes(task.transferred)}
        </div>
      )}
    </div>
  );
}

export function Transfers({
  open,
  tasks,
  onClose,
  onPause,
  onResume,
  onCancel,
  onRemove,
  onClear,
  onReveal,
}: {
  open: boolean;
  tasks: TransferTask[];
  onClose: () => void;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onCancel: (id: string) => void;
  onRemove: (id: string) => void;
  onClear: () => void;
  onReveal: (path: string) => void;
}) {
  const { active, finished } = useMemo(() => {
    const activeTasks = tasks.filter((task) => !["done", "failed", "canceled"].includes(task.status));
    const finishedTasks = tasks.filter((task) => ["done", "failed", "canceled"].includes(task.status));
    return { active: activeTasks, finished: finishedTasks };
  }, [tasks]);
  // 面板一次最多渲染这么多行，避免几千个任务把界面卡死
  const [shown, setShown] = useState(100);
  const activeShown = active.slice(0, shown);
  const finishedShown = finished.slice(0, shown);
  const hidden = active.length + finished.length - activeShown.length - finishedShown.length;

  if (!open) return null;

  return (
    <div
      className={cx(
        "glass-strong animate-rise absolute top-[52px] right-3 bottom-3 z-30 flex w-[360px] flex-col overflow-hidden rounded-2xl",
      )}
      style={{ boxShadow: "var(--shadow)" }}
    >
      <div
        className="flex shrink-0 items-center justify-between px-3.5 py-3"
        style={{ borderBottom: "1px solid var(--border)" }}
      >
        <div className="flex items-center gap-2">
          <span className="text-[13px] font-semibold">传输任务</span>
          <span className="badge">{active.length}</span>
        </div>
        <div className="flex items-center gap-1">
          {finished.length > 0 ? (
            <Button variant="ghost" size="sm" onClick={onClear}>
              清除已完成
            </Button>
          ) : null}
          <IconButton icon={<X size={15} />} onClick={onClose} title="关闭" />
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2.5">
        {tasks.length === 0 && open ? (
          <div className="flex flex-col items-center gap-2 px-4 py-16 text-center">
            <div
              className="flex h-12 w-12 items-center justify-center rounded-2xl"
              style={{ background: "var(--accent-weak)", color: "var(--accent)" }}
            >
              <ArrowDownToLine size={20} />
            </div>
            <div className="text-[13px] font-medium">暂无传输任务</div>
            <div className="text-[11.5px] leading-relaxed" style={{ color: "var(--muted)" }}>
              上传或下载的文件会在这里排队，关闭应用后也能继续
            </div>
          </div>
        ) : null}

        {active.length > 0 ? (
          <>
            <div className="px-1 pt-1 text-[10.5px] font-semibold uppercase" style={{ color: "var(--muted)" }}>
              进行中
            </div>
            {activeShown.map((task) => (
              <TaskRow
                key={task.id}
                task={task}
                onPause={onPause}
                onResume={onResume}
                onCancel={onCancel}
                onRemove={onRemove}
                onReveal={onReveal}
              />
            ))}
          </>
        ) : null}

        {finished.length > 0 ? (
          <>
            <div className="px-1 pt-2 text-[10.5px] font-semibold uppercase" style={{ color: "var(--muted)" }}>
              已结束
            </div>
            {finishedShown.map((task) => (
              <TaskRow
                key={task.id}
                task={task}
                onPause={onPause}
                onResume={onResume}
                onCancel={onCancel}
                onRemove={onRemove}
                onReveal={onReveal}
              />
            ))}
          </>
        ) : null}
        {hidden > 0 ? (
          <Button variant="ghost" size="sm" onClick={() => setShown((n) => n + 200)}>
            显示更多（还有 {hidden} 项）
          </Button>
        ) : null}
      </div>
    </div>
  );
}
