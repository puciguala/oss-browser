import { useMemo, useState } from "react";
import { KeyRound, Loader2 } from "lucide-react";
import { api } from "./lib/api";
import type { AccountMeta } from "./lib/types";
import { Button, Field, Select, TextInput, cx, useToast } from "./ui";
import { DEFAULT_REGION, REGIONS, endpointOf } from "./lib/regions";
import logo from "./assets/logo.png";


export function Login({
  accounts,
  initial,
  onSuccess,
  embedded,
}: {
  accounts: AccountMeta[];
  initial?: AccountMeta | null;
  onSuccess: (accountId: string) => void;
  embedded?: boolean;
}) {
  const toast = useToast();
  const [id, setId] = useState(initial?.id ?? "");
  const [secret, setSecret] = useState("");
  const [label, setLabel] = useState(initial?.label ?? "");
  const [region, setRegion] = useState(initial?.region ?? DEFAULT_REGION);
  const [endpoint, setEndpoint] = useState(initial?.endpoint ?? endpointOf(DEFAULT_REGION));
  const [customEndpoint, setCustomEndpoint] = useState(
    Boolean(initial?.endpoint && initial.endpoint !== endpointOf(initial.region)),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const derivedEndpoint = useMemo(() => endpointOf(region), [region]);
  const effectiveEndpoint = customEndpoint ? endpoint : derivedEndpoint;

  const submit = async (overrides?: { id: string; secret: string; region: string; endpoint: string; label: string }) => {
    const payload = overrides ?? {
      id: id.trim(),
      secret: secret.trim(),
      region,
      endpoint: effectiveEndpoint,
      label,
    };
    if (!payload.id) {
      setError("请输入 AccessKey ID");
      return;
    }
    if (!payload.secret && !accounts.some((item) => item.id === payload.id)) {
      setError("请输入 AccessKey Secret");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api.login(payload);
      toast.push("success", "登录成功");
      onSuccess(payload.id);
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const card = (
    <div className={cx("w-full max-w-[420px]", embedded && "max-w-none")}>
      {!embedded ? (
        <div className="mb-7 flex flex-col items-center text-center">
          <img
            src={logo}
            alt="OSS Browser"
            draggable={false}
            className="mb-4 h-[72px] w-[72px] rounded-[19px] object-cover"
            style={{ boxShadow: "0 18px 50px rgba(124,58,237,0.28)" }}
          />
          <h1 className="text-[22px] font-semibold tracking-tight">OSS Browser</h1>
          <p className="mt-1 text-[12.5px]" style={{ color: "var(--muted)" }}>
            用 AccessKey 连接你的阿里云对象存储
          </p>
        </div>
      ) : null}

      <div
        className={cx("glass-strong rounded-2xl p-5", !embedded && "shadow-2xl")}
        style={embedded ? { border: "none", background: "transparent", boxShadow: "none" } : undefined}
      >
        <div className="flex flex-col gap-3.5">
          <Field label="AccessKey ID">
            <TextInput
              autoFocus
              spellCheck={false}
              value={id}
              placeholder="LTAI5t..."
              onChange={(event) => setId(event.target.value)}
              onKeyDown={(event) => event.key === "Enter" && void submit()}
            />
          </Field>

          <Field
            label="AccessKey Secret"
            hint={accounts.some((item) => item.id === id.trim()) ? "留空则使用已保存的密钥" : undefined}
          >
            <TextInput
              type="password"
              spellCheck={false}
              value={secret}
              placeholder="••••••••••••••••••••"
              onChange={(event) => setSecret(event.target.value)}
              onKeyDown={(event) => event.key === "Enter" && void submit()}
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
            <Field label="备注（可选）">
              <TextInput
                value={label}
                placeholder="公司 / 项目名"
                onChange={(event) => setLabel(event.target.value)}
              />
            </Field>
          </div>

          <button
            type="button"
            className="self-start text-[12px]"
            style={{ color: "var(--muted)" }}
            onClick={() => setCustomEndpoint((prev) => !prev)}
          >
            {customEndpoint ? "使用默认 Endpoint" : "自定义 Endpoint"}
          </button>

          {customEndpoint ? (
            <Field label="Endpoint" hint="不带 https://">
              <TextInput
                spellCheck={false}
                value={endpoint}
                placeholder="oss-cn-hangzhou.aliyuncs.com"
                onChange={(event) => setEndpoint(event.target.value)}
              />
            </Field>
          ) : (
            <div className="text-[12px]" style={{ color: "var(--muted)" }}>
              Endpoint：<span className="tabular">{effectiveEndpoint}</span>
            </div>
          )}

          {error ? (
            <div
              className="rounded-lg px-3 py-2 text-[12px] leading-relaxed break-all"
              style={{ background: "color-mix(in srgb, var(--danger) 12%, transparent)", color: "var(--danger)" }}
            >
              {error}
            </div>
          ) : null}

          <Button
            variant="primary"
            className="mt-1 w-full !py-2.5"
            loading={busy}
            icon={busy ? undefined : <KeyRound size={15} />}
            onClick={() => void submit()}
          >
            {busy ? "正在验证 AK…" : "登录"}
          </Button>

        </div>
      </div>

      {accounts.length > 0 ? (
        <div className="mt-5">
          <div className="mb-2 text-[12px]" style={{ color: "var(--muted)" }}>
            最近使用
          </div>
          <div className="flex flex-col gap-1.5">
            {accounts.slice(0, 4).map((account) => {
              const polar = account.region;
              return (
                <button
                  key={account.id}
                  disabled={busy}
                  onClick={() =>
                    void submit({
                      id: account.id,
                      secret: "",
                      region: account.region,
                      endpoint: account.endpoint,
                      label: account.label,
                    })
                  }
                  className="glass flex items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:brightness-105"
                >
                  <div
                    className="flex h-8 w-8 items-center justify-center rounded-lg text-[12px] font-semibold"
                    style={{ background: "var(--accent-weak)", color: "var(--accent-strong)" }}
                  >
                    {(account.label || account.id).slice(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium">{account.label || account.id}</div>
                    <div className="truncate text-[11px]" style={{ color: "var(--muted)" }}>
                      {account.id} · {polar}
                    </div>
                  </div>
                  {busy ? <Loader2 size={14} className="animate-spin" /> : null}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );

  if (embedded) return card;

  return (
    <div className="relative flex h-full w-full items-center justify-center p-6">
      <div className="drag-region absolute inset-x-0 top-0 h-[52px]" />
      {card}
    </div>
  );
}
