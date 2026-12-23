import { useEffect, useMemo, useState } from "react";
import {
  ArrowDownToLine,
  Code2,
  ExternalLink,
  Eye,
  FileQuestion,
  Link2,
  Music4,
  X,
} from "lucide-react";
import { api } from "./lib/api";
import type { ObjectEntry, ObjectMeta } from "./lib/types";
import { extOf, fmtBytes, fmtDate, previewKind } from "./lib/format";
import { Button, IconButton, Spinner, useToast } from "./ui";

const TEXT_LIMIT = 1024 * 1024;

type Mode = "source" | "render";

export function Preview({
  account,
  bucket,
  entry,
  onClose,
  onDownload,
}: {
  account: string;
  bucket: string;
  entry: ObjectEntry;
  onClose: () => void;
  onDownload: (entry: ObjectEntry) => void;
}) {
  const toast = useToast();
  const kind = previewKind(entry.name);
  const ext = extOf(entry.name);
  const isHtml = ext === "html" || ext === "htm";
  const isJson = ext === "json";
  const isText = kind === "text";
  const [mode, setMode] = useState<Mode>(isHtml ? "render" : "source");
  const [url, setUrl] = useState("");
  const [text, setText] = useState<string | null>(null);
  const [meta, setMeta] = useState<ObjectMeta | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    setUrl("");
    setText(null);
    setError("");
    setMeta(null);
    setLoading(true);
    (async () => {
      try {
        const metaTask = api.meta(account, bucket, entry.key).catch(() => null);
        if (kind === "text" || entry.size > TEXT_LIMIT * 200) {
          if (kind === "text") {
            const content = await api.text(account, bucket, entry.key, TEXT_LIMIT);
            if (!cancelled) setText(content);
          }
        }
        if (kind !== "text" || isHtml) {
          // 公开可读的桶直接用原始地址，只有私有桶才签名
          const info = await api.shareInfo(account, bucket, entry.key, 3600);
          if (!cancelled) setUrl(info.urls[0]?.url ?? "");
        }
        const info = await metaTask;
        if (!cancelled && info) setMeta(info);
      } catch (err) {
        if (!cancelled) setError(String(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [account, bucket, entry.key, entry.size, kind, isHtml]);

  const body = useMemo(() => {
    if (text === null) return "";
    if (!isJson) return text;
    try {
      return JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      return text;
    }
  }, [text, isJson]);

  const copyLink = async () => {
    try {
      const link =
        url || (await api.shareInfo(account, bucket, entry.key, 3600)).urls[0]?.url;
      if (!link) throw new Error("该桶没有可用域名");
      await navigator.clipboard.writeText(link);
      toast.push("success", "链接已复制");
    } catch (err) {
      toast.push("error", String(err));
    }
  };

  const openInBrowser = async () => {
    try {
      const link =
        url || (await api.shareInfo(account, bucket, entry.key, 3600)).urls[0]?.url;
      if (!link) throw new Error("该桶没有可用域名");
      await api.openUrl(link);
    } catch (err) {
      toast.push("error", `打开失败：${String(err)}`);
    }
  };

  const codeBlock = (content: string) => (
    <pre
      className="h-full w-full overflow-auto p-5 text-[12px] leading-[1.65]"
      style={{
        color: "#dfe8f4",
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
        userSelect: "text",
        whiteSpace: "pre-wrap",
        wordBreak: "break-word",
      }}
    >
      {content || "（空文件）"}
    </pre>
  );

  return (
    <div
      className="animate-fade fixed inset-0 z-[90] flex flex-col pt-[var(--preview-pad)]"
      style={{ background: "var(--pv-bg)", backdropFilter: "blur(12px)" }}
    >
      <div data-tauri-drag-region="deep" className="drag-region absolute inset-x-0 top-0 h-[30px]" />
      <div
        className="flex shrink-0 items-center gap-3 px-6 py-4"
        style={{ borderBottom: "1px solid rgba(255,255,255,0.08)", color: "#fff" }}
      >
        <div className="flex min-w-0 items-center gap-2 text-[13.5px] font-semibold">
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ background: "var(--cyan)", boxShadow: "0 0 10px var(--cyan)" }}
          />
          <span className="truncate">{entry.name}</span>
        </div>
        <span className="ml-1 hidden min-w-0 truncate text-[11px] md:inline" style={{ color: "rgba(255,255,255,0.5)" }}>
          {fmtBytes(entry.size)}
          {meta ? ` · ${meta.contentType || "未知类型"}` : ""}
          {entry.lastModified ? ` · ${fmtDate(entry.lastModified)}` : ""}
          {` · ${bucket}`}
        </span>

        <div className="ml-auto flex shrink-0 items-center gap-1">
          {isHtml ? (
            <div
              className="mr-1 flex rounded-[9px] p-0.5"
              style={{ border: "1px solid rgba(255,255,255,0.16)" }}
            >
              {(
                [
                  ["render", <Eye key="e" size={12} />, "渲染"],
                  ["source", <Code2 key="c" size={12} />, "源码"],
                ] as const
              ).map(([value, icon, label]) => (
                <button
                  key={value}
                  onClick={() => setMode(value)}
                  className="flex items-center gap-1 rounded-[7px] px-2 py-1 text-[11px] transition-colors"
                  style={
                    mode === value
                      ? { background: "rgba(255,255,255,0.16)", color: "#fff" }
                      : { color: "rgba(255,255,255,0.6)" }
                  }
                >
                  {icon}
                  {label}
                </button>
              ))}
            </div>
          ) : null}
          <HeaderAction icon={<Link2 size={13} />} label="复制链接" onClick={() => void copyLink()} />
          <HeaderAction icon={<ExternalLink size={13} />} label="浏览器打开" onClick={() => void openInBrowser()} />
          <HeaderAction icon={<ArrowDownToLine size={13} />} label="下载" onClick={() => onDownload(entry)} />
          <IconButton icon={<X size={17} />} title="关闭 (Esc)" onClick={onClose} className="!text-white/70" />
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-6">
        {error ? (
          <div
            className="max-w-md rounded-xl px-4 py-3 text-[12.5px]"
            style={{ background: "rgba(251,113,133,0.14)", color: "#ffd0d8" }}
          >
            {error}
          </div>
        ) : loading ? (
          <Spinner size={22} />
        ) : kind === "image" ? (
          url ? (
            <img src={url} alt={entry.name} className="max-h-full max-w-full rounded-xl object-contain" />
          ) : (
            <Notice text="无法加载图片" />
          )
        ) : kind === "video" ? (
          url ? (
            <video src={url} controls className="max-h-full max-w-full rounded-xl bg-black" />
          ) : (
            <Notice text="无法加载视频" />
          )
        ) : kind === "audio" ? (
          <div
            className="flex w-[380px] flex-col items-center gap-4 rounded-2xl p-6"
            style={{ background: "rgba(255,255,255,0.06)" }}
          >
            <div
              className="flex h-16 w-16 items-center justify-center rounded-2xl"
              style={{ background: "var(--accent-weak)", color: "var(--cyan)" }}
            >
              <Music4 size={26} />
            </div>
            <div className="max-w-full truncate text-[13px] text-white">{entry.name}</div>
            {url ? <audio src={url} controls className="w-full" /> : <Spinner size={18} />}
          </div>
        ) : kind === "pdf" ? (
          url ? (
            <iframe src={url} title={entry.name} className="h-full w-full rounded-xl bg-white" />
          ) : (
            <Notice text="无法加载 PDF" />
          )
        ) : isHtml ? (
          mode === "render" ? (
            url ? (
              <iframe
                src={url}
                title={entry.name}
                sandbox="allow-scripts allow-forms allow-popups allow-same-origin"
                className="h-full w-full rounded-xl bg-white"
              />
            ) : (
              <Spinner size={22} />
            )
          ) : (
            <div className="h-full w-full overflow-hidden rounded-xl" style={{ background: "rgba(255,255,255,0.05)" }}>
              {codeBlock(body)}
            </div>
          )
        ) : isText ? (
          text === null ? (
            <Spinner size={22} />
          ) : (
            <div className="flex h-full w-full flex-col gap-2">
              {entry.size > TEXT_LIMIT ? (
                <div className="shrink-0 text-[11px]" style={{ color: "rgba(255,255,255,0.55)" }}>
                  文件较大，仅展示前 1 MB 内容
                </div>
              ) : null}
              <div className="min-h-0 flex-1 overflow-hidden rounded-xl" style={{ background: "rgba(255,255,255,0.05)" }}>
                {codeBlock(body)}
              </div>
            </div>
          )
        ) : (
          <div
            className="flex w-[380px] flex-col items-center gap-3 rounded-2xl p-6 text-center"
            style={{ background: "rgba(255,255,255,0.06)" }}
          >
            <FileQuestion size={30} style={{ color: "rgba(255,255,255,0.45)" }} />
            <div className="text-[13px] text-white">该格式暂不支持预览</div>
            <div className="text-[11.5px]" style={{ color: "rgba(255,255,255,0.5)" }}>
              下载后使用本地应用打开
            </div>
            <Button variant="primary" size="sm" icon={<ArrowDownToLine size={13} />} onClick={() => onDownload(entry)}>
              下载文件
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function HeaderAction({
  icon,
  label,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="flex items-center gap-1.5 rounded-[9px] px-2.5 py-[7px] text-[11.5px] transition-all hover:-translate-y-px"
      style={{ color: "rgba(255,255,255,0.72)" }}
      onMouseEnter={(event) => {
        event.currentTarget.style.background = "rgba(255,255,255,0.12)";
        event.currentTarget.style.color = "#fff";
      }}
      onMouseLeave={(event) => {
        event.currentTarget.style.background = "transparent";
        event.currentTarget.style.color = "rgba(255,255,255,0.72)";
      }}
    >
      {icon}
      {label}
    </button>
  );
}

function Notice({ text }: { text: string }) {
  return (
    <div className="rounded-xl px-4 py-3 text-[12.5px]" style={{ background: "rgba(255,255,255,0.06)", color: "#fff" }}>
      {text}
    </div>
  );
}
