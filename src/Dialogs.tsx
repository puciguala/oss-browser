import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import {
  Copy,
  ExternalLink,
  FolderInput,
  Globe,
  KeyRound,
  Lock,
  Minus,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { api } from "./lib/api";
import type { AccountMeta, BucketInfo, Favorite, ObjectEntry, ObjectMeta, Settings, ShareInfo } from "./lib/types";
import type { Update } from "@tauri-apps/plugin-updater";
import { Button, Field, Modal, Select, SwitchRow, TextInput, useToast } from "./ui";
import { fmtBytes, fmtDate, storageLabel } from "./lib/format";
import { DEFAULT_REGION, REGIONS, endpointOf } from "./lib/regions";
import { checkForUpdate, installUpdate } from "./lib/updater";

export function PromptDialog({
  title,
  subtitle,
  label,
  initial = "",
  placeholder,
  hint,
  confirmText = "确定",
  onClose,
  onSubmit,
}: {
  title: string;
  subtitle?: ReactNode;
  label: string;
  initial?: string;
  placeholder?: string;
  hint?: ReactNode;
  confirmText?: string;
  onSubmit: (value: string) => Promise<void> | void;
  onClose: () => void;
}) {
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  return (
    <Modal
      title={title}
      subtitle={subtitle}
      width={460}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!value.trim()}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                await onSubmit(value.trim());
                onClose();
              } catch (err) {
                setError(String(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            {confirmText}
          </Button>
        </>
      }
    >
      <Field label={label} hint={hint}>
        <TextInput
          autoFocus
          value={value}
          placeholder={placeholder}
          spellCheck={false}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && value.trim()) {
              event.preventDefault();
              Promise.resolve(onSubmit(value.trim()))
                .then(onClose)
                .catch((err) => setError(String(err)));
            }
          }}
        />
      </Field>
      {error ? (
        <div className="mt-2 text-[12px]" style={{ color: "var(--danger)" }}>
          {error}
        </div>
      ) : null}
    </Modal>
  );
}

export function ConfirmDialog({
  title,
  message,
  confirmText = "删除",
  confirmVariant = "danger",
  onConfirm,
  onClose,
}: {
  title: string;
  message: ReactNode;
  confirmText?: string;
  confirmVariant?: "default" | "primary" | "ghost" | "danger";
  onConfirm: () => Promise<void> | void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  return (
    <Modal
      title={title}
      width={430}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button
            variant={confirmVariant}
            loading={busy}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                await onConfirm();
                onClose();
              } catch (err) {
                setError(String(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            {confirmText}
          </Button>
        </>
      }
    >
      <div className="text-[12.5px] leading-relaxed" style={{ color: "var(--muted)" }}>
        {message}
      </div>
      {error ? (
        <div className="mt-2 text-[12px]" style={{ color: "var(--danger)" }}>
          {error}
        </div>
      ) : null}
    </Modal>
  );
}

const EXPIRY_OPTIONS: Array<[number, string]> = [
  [300, "5 分钟"],
  [3600, "1 小时"],
  [86400, "1 天"],
  [604800, "7 天"],
];

export function ShareDialog({
  account,
  bucket,
  entry,
  onClose,
}: {
  account: string;
  bucket: string;
  entry: ObjectEntry;
  onClose: () => void;
}) {
  const toast = useToast();
  const [expires, setExpires] = useState(3600);
  const [info, setInfo] = useState<ShareInfo | null>(null);
  const [selected, setSelected] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    setBusy(true);
    setError("");
    api
      .shareInfo(account, bucket, entry.key, expires)
      .then((value) => {
        if (cancelled) return;
        setInfo(value);
        setSelected(0);
      })
      .catch((err) => {
        if (!cancelled) setError(String(err));
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [account, bucket, entry.key, expires]);

  const url = info?.urls[selected]?.url ?? "";

  return (
    <Modal
      title="分享链接"
      subtitle={entry.key}
      width={560}
      onClose={onClose}
      footer={
        <>
          <Button
            variant="default"
            icon={<ExternalLink size={13} />}
            disabled={!url}
            onClick={() => void api.openUrl(url).catch((err) => toast.push("error", String(err)))}
          >
            打开
          </Button>
          <Button
            variant="primary"
            icon={<Copy size={13} />}
            disabled={!url}
            onClick={async () => {
              await navigator.clipboard.writeText(url);
              toast.push("success", "链接已复制");
            }}
          >
            复制链接
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {info ? (
          <div
            className="flex items-center gap-2 rounded-lg px-3 py-2 text-[11.5px]"
            style={{
              background: info.public ? "color-mix(in srgb, var(--ok) 12%, transparent)" : "var(--row-hover)",
              color: info.public ? "var(--ok)" : "var(--muted)",
            }}
          >
            {info.public ? <Globe size={13} /> : <Lock size={13} />}
            {info.public
              ? `桶 ACL 为 ${info.acl}，直接用公开地址，不需要签名`
              : "桶为私有读写，链接带签名并受有效期限制"}
          </div>
        ) : null}

        <Field label="访问域名" hint={info ? `${info.urls.length} 个可用地址` : undefined}>
          <Select
            value={selected}
            disabled={!info || busy}
            onChange={(event) => setSelected(Number(event.target.value))}
          >
            {(info?.urls ?? []).map((item, index) => (
              <option key={item.label} value={index}>
                {item.label}
                {index === (info?.urls.length ?? 0) - 1 ? "（默认）" : ""}
              </option>
            ))}
          </Select>
        </Field>

        <Field label="有效期" hint={info?.public ? "公开桶不生效" : undefined}>
          <Select
            value={expires}
            disabled={info?.public}
            onChange={(event) => setExpires(Number(event.target.value))}
          >
            {EXPIRY_OPTIONS.map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </Select>
        </Field>

        <Field label="链接">
          <textarea
            readOnly
            value={error || url}
            rows={4}
            className="field resize-none font-mono text-[11px]"
            style={{ color: error ? "var(--danger)" : undefined, userSelect: "text" }}
          />
        </Field>
        {busy ? (
          <div className="text-[11.5px]" style={{ color: "var(--muted)" }}>
            正在生成…
          </div>
        ) : null}
      </div>
    </Modal>
  );
}

export function MetaDialog({
  account,
  bucket,
  entry,
  onClose,
}: {
  account: string;
  bucket: string;
  entry: ObjectEntry;
  onClose: () => void;
}) {
  const [meta, setMeta] = useState<ObjectMeta | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    api
      .meta(account, bucket, entry.key)
      .then((value) => {
        if (!cancelled) setMeta(value);
      })
      .catch((err) => {
        if (!cancelled) setError(String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [account, bucket, entry.key]);

  const rows: Array<[string, string]> = meta
    ? [
        ["对象路径", meta.key],
        ["大小", fmtBytes(meta.size)],
        ["存储类型", storageLabel(meta.storageClass)],
        ["修改时间", fmtDate(meta.lastModified)],
        ["Content-Type", meta.contentType || "—"],
        ["Cache-Control", meta.cacheControl || "—"],
        ["Content-Disposition", meta.contentDisposition || "—"],
        ["ETag", meta.etag || "—"],
        ...meta.userMeta.map((pair): [string, string] => [`x-oss-meta-${pair.name}`, pair.value]),
      ]
    : [];

  return (
    <Modal title="对象元数据" subtitle={entry.key} width={600} onClose={onClose}>
      {error ? (
        <div className="text-[12px]" style={{ color: "var(--danger)" }}>
          {error}
        </div>
      ) : !meta ? (
        <div className="py-8 text-center text-[12px]" style={{ color: "var(--muted)" }}>
          读取中…
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl" style={{ border: "1px solid var(--border)" }}>
          {rows.map(([label, value], index) => (
            <div
              key={`${label}-${index}`}
              className="grid grid-cols-[150px_1fr] gap-3 px-3 py-2 text-[11.5px]"
              style={{
                borderTop: index === 0 ? undefined : "1px solid var(--border)",
              }}
            >
              <span style={{ color: "var(--muted)" }}>{label}</span>
              <span className="break-all font-mono" style={{ userSelect: "text" }}>
                {value}
              </span>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

export function MoveDialog({
  account,
  buckets,
  sourceBucket,
  entries,
  onClose,
  onDone,
}: {
  account: string;
  buckets: BucketInfo[];
  sourceBucket: string;
  entries: ObjectEntry[];
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const [bucket, setBucket] = useState(sourceBucket);
  const [prefix, setPrefix] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  return (
    <Modal
      title="移动到…"
      subtitle={`${entries.length} 个项目`}
      width={480}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button
            variant="primary"
            loading={busy}
            icon={<FolderInput size={13} />}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                const count = await api.copy(
                  account,
                  sourceBucket,
                  entries.map((entry) => entry.key),
                  bucket,
                  prefix,
                  true,
                );
                toast.push("success", `已移动 ${count} 个对象`);
                onDone();
                onClose();
              } catch (err) {
                setError(String(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            移动
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label="目标桶">
          <Select value={bucket} onChange={(event) => setBucket(event.target.value)}>
            {buckets.map((item) => (
              <option key={item.name} value={item.name}>
                {item.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="目标目录" hint="留空为桶根目录，以 / 结尾">
          <TextInput
            value={prefix}
            placeholder="path/to/dir/"
            spellCheck={false}
            onChange={(event) => setPrefix(event.target.value)}
          />
        </Field>
        {error ? (
          <div className="text-[12px]" style={{ color: "var(--danger)" }}>
            {error}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}

export function AccountDialog({
  account,
  onClose,
  onSaved,
}: {
  account?: AccountMeta | null;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const toast = useToast();
  const [id, setId] = useState(account?.id ?? "");
  const [secret, setSecret] = useState("");
  const [label, setLabel] = useState(account?.label ?? "");
  const [region, setRegion] = useState(account?.region ?? DEFAULT_REGION);
  const [endpoint, setEndpoint] = useState(account?.endpoint ?? endpointOf(account?.region ?? DEFAULT_REGION));
  const [customEndpoint, setCustomEndpoint] = useState(
    Boolean(account?.endpoint && account.endpoint !== endpointOf(account.region)),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const editing = Boolean(account);

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const target = id.trim();
      await api.login({
        id: target,
        secret: secret.trim(),
        region,
        endpoint: customEndpoint ? endpoint.trim() : endpointOf(region),
        label: label.trim(),
      });
      if (account && account.id !== target) await api.removeAccount(account.id);
      toast.push("success", editing ? "账号已更新" : "账号已添加");
      onSaved(target);
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={editing ? "编辑账号" : "新增账号"}
      subtitle={editing ? "AK 轮换时可在这里替换密钥" : undefined}
      width={520}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button
            variant="primary"
            loading={busy}
            icon={<KeyRound size={13} />}
            disabled={!id.trim() || (!editing && !secret.trim())}
            onClick={() => void submit()}
          >
            {editing ? "保存" : "添加"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label="AccessKey ID">
          <TextInput value={id} spellCheck={false} onChange={(event) => setId(event.target.value)} />
        </Field>
        <Field
          label="AccessKey Secret"
          hint={editing ? "留空则不修改" : undefined}
        >
          <TextInput
            type="password"
            value={secret}
            placeholder={editing ? "••••••••（不修改）" : ""}
            onChange={(event) => setSecret(event.target.value)}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="地域">
            <Select
              value={region}
              onChange={(event) => {
                setRegion(event.target.value);
                if (!customEndpoint) setEndpoint(endpointOf(event.target.value));
              }}
            >
              {REGIONS.map(([value, text]) => (
                <option key={value} value={value}>
                  {text}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="备注">
            <TextInput value={label} placeholder="公司 / 项目名" onChange={(event) => setLabel(event.target.value)} />
          </Field>
        </div>
        <button
          type="button"
          className="self-start text-[11.5px]"
          style={{ color: "var(--accent)" }}
          onClick={() => setCustomEndpoint((prev) => !prev)}
        >
          {customEndpoint ? "使用默认 Endpoint" : "自定义 Endpoint"}
        </button>
        {customEndpoint ? (
          <Field label="Endpoint" hint="不带 https://">
            <TextInput value={endpoint} spellCheck={false} onChange={(event) => setEndpoint(event.target.value)} />
          </Field>
        ) : null}
        {error ? (
          <div
            className="rounded-lg px-3 py-2 text-[11.5px] break-all"
            style={{ background: "color-mix(in srgb, var(--danger) 12%, transparent)", color: "var(--danger)" }}
          >
            {error}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}

export function SettingsDialog({
  settings,
  accounts,
  favorites,
  version,
  dataDir,
  onClose,
  onSave,
  onEditAccount,
  onRemoveAccount,
}: {
  settings: Settings;
  accounts: AccountMeta[];
  favorites: Favorite[];
  version: string;
  dataDir: string;
  onClose: () => void;
  onSave: (next: Settings) => Promise<void>;
  onEditAccount: (id: string) => void;
  onRemoveAccount: (id: string) => void;
}) {
  const [draft, setDraft] = useState<Settings>(settings);
  const [busy, setBusy] = useState(false);
  const [updateStatus, setUpdateStatus] = useState<
    | { kind: "idle" }
    | { kind: "checking" }
    | { kind: "latest" }
    | { kind: "available"; update: Update }
    | { kind: "installing"; version: string; percent: number | null }
    | { kind: "error"; message: string }
  >({ kind: "idle" });
  const toast = useToast();

  const checkUpdate = async () => {
    setUpdateStatus({ kind: "checking" });
    try {
      const update = await checkForUpdate();
      setUpdateStatus(update ? { kind: "available", update } : { kind: "latest" });
    } catch (error) {
      setUpdateStatus({ kind: "error", message: String(error) });
    }
  };

  const startInstall = async (update: Update) => {
    setUpdateStatus({ kind: "installing", version: update.version, percent: null });
    try {
      await installUpdate(update, (percent) =>
        setUpdateStatus({ kind: "installing", version: update.version, percent }),
      );
    } catch (error) {
      setUpdateStatus({ kind: "error", message: String(error) });
    }
  };

  const updateText =
    updateStatus.kind === "idle"
      ? `当前版本 v${version}`
      : updateStatus.kind === "checking"
        ? "正在检查更新…"
        : updateStatus.kind === "latest"
          ? "当前已是最新版本"
          : updateStatus.kind === "available"
            ? `发现新版本 v${updateStatus.update.version}`
            : updateStatus.kind === "installing"
              ? `正在下载并安装 v${updateStatus.version}：${
                  updateStatus.percent === null ? "准备中" : `${updateStatus.percent}%`
                }`
              : `检查更新失败：${updateStatus.message}`;

  const numbers = [
    { key: "uploadConcurrency" as const, label: "上传并发", min: 1, max: 8 },
    { key: "downloadConcurrency" as const, label: "下载并发", min: 1, max: 8 },
    { key: "partSizeMb" as const, label: "分片大小 (MB)", min: 1, max: 64 },
    { key: "retries" as const, label: "失败重试", min: 1, max: 10 },
  ];

  return (
    <Modal
      title="设置"
      width={560}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button
            variant="primary"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onSave(draft);
                toast.push("success", "设置已保存");
                onClose();
              } catch (err) {
                toast.push("error", String(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            保存
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div
          className="flex items-center justify-between rounded-xl px-3 py-2"
          style={{ background: "var(--row-hover)" }}
        >
          <span className="text-[12px]">界面色系</span>
          <div className="flex gap-0.5 rounded-[9px] p-0.5" style={{ border: "1px solid var(--border)" }}>
            {(
              [
                ["auto", "自动"],
                ["light", "浅色"],
                ["dark", "深色"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                className="h-[22px] rounded-[7px] px-2.5 text-[11px] transition-colors"
                style={
                  draft.theme === value
                    ? { background: "var(--row-active)", color: "var(--text)" }
                    : { color: "var(--muted-2)" }
                }
                onClick={() => setDraft((prev) => ({ ...prev, theme: value }))}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          {numbers.map((item) => (
            <div
              key={item.key}
              className="flex items-center justify-between rounded-xl px-3 py-2"
              style={{ background: "var(--row-hover)" }}
            >
              <span className="text-[12px]">{item.label}</span>
              <div className="flex items-center gap-1">
                <button
                  className="icon-btn !h-6 !w-6"
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      [item.key]: Math.max(item.min, (prev[item.key] as number) - 1),
                    }))
                  }
                >
                  <Minus size={12} />
                </button>
                <span className="tabular w-7 text-center text-[12px]">{draft[item.key] as number}</span>
                <button
                  className="icon-btn !h-6 !w-6"
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      [item.key]: Math.min(item.max, (prev[item.key] as number) + 1),
                    }))
                  }
                >
                  <Plus size={12} />
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className="flex flex-col gap-2">
          <SwitchRow
            label="传输完成后发送系统通知"
            checked={draft.notifications}
            onChange={(next) => setDraft((prev) => ({ ...prev, notifications: next }))}
          />
          <SwitchRow
            label="图片使用缩略图网格"
            checked={draft.thumbnails}
            onChange={(next) => setDraft((prev) => ({ ...prev, thumbnails: next }))}
          />
        </div>

        <div>
          <div className="mb-1.5 text-[11px] tracking-wide uppercase" style={{ color: "var(--muted-2)" }}>
            更新
          </div>
          <div className="flex flex-col gap-2">
            <SwitchRow
              label="启动时自动检查更新"
              checked={draft.autoCheckUpdates}
              onChange={(next) => setDraft((prev) => ({ ...prev, autoCheckUpdates: next }))}
            />
            <SwitchRow
              label="发现新版本时自动下载并安装（会重启应用）"
              checked={draft.autoInstallUpdates}
              onChange={(next) =>
                setDraft((prev) => ({
                  ...prev,
                  autoInstallUpdates: next,
                  autoCheckUpdates: next ? true : prev.autoCheckUpdates,
                }))
              }
            />
            <div
              className="flex items-center justify-between gap-3 rounded-xl px-3 py-2"
              style={{ background: "var(--row-hover)" }}
            >
              <span className="min-w-0 text-[11.5px] leading-relaxed" style={{ color: "var(--muted)" }}>
                {updateText}
              </span>
              {updateStatus.kind === "available" ? (
                <Button
                  variant="primary"
                  size="sm"
                  icon={<RefreshCw size={12} />}
                  onClick={() => void startInstall(updateStatus.update)}
                >
                  下载并安装
                </Button>
              ) : (
                <Button
                  variant="default"
                  size="sm"
                  icon={<RefreshCw size={12} />}
                  loading={updateStatus.kind === "checking"}
                  disabled={updateStatus.kind === "installing"}
                  onClick={() => void checkUpdate()}
                >
                  检查更新
                </Button>
              )}
            </div>
          </div>
        </div>

        <div>
          <div className="mb-1.5 text-[11px] tracking-wide uppercase" style={{ color: "var(--muted-2)" }}>
            账号
          </div>
          <div className="flex flex-col gap-1.5">
            {accounts.map((item) => (
              <div
                key={item.id}
                className="flex items-center gap-2 rounded-xl px-2.5 py-2"
                style={{ background: "var(--row-hover)" }}
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12px]">{item.label || item.id}</div>
                  <div className="truncate text-[10.5px]" style={{ color: "var(--muted-2)" }}>
                    {item.id} · {item.region}
                  </div>
                </div>
                <button className="icon-btn !h-7 !w-7" title="编辑 / 更新 AK" onClick={() => onEditAccount(item.id)}>
                  <KeyRound size={13} />
                </button>
                <button className="icon-btn !h-7 !w-7" title="移除账号" onClick={() => onRemoveAccount(item.id)}>
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="text-[11px] leading-relaxed" style={{ color: "var(--muted-2)" }}>
          数据目录：{dataDir}
          <br />
          收藏 {favorites.length} 项 · 版本 v{version}
        </div>
      </div>
    </Modal>
  );
}
