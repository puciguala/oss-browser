import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, CheckCircle2, Info, Loader2, X } from "lucide-react";

export const cx = (...parts: Array<string | false | null | undefined>) =>
  parts.filter(Boolean).join(" ");

export function PulseLoader({ small, className }: { small?: boolean; className?: string }) {
  return (
    <div className={cx("ld-pulse", small && "sm", className)} role="status" aria-label="加载中">
      {Array.from({ length: 9 }).map((_, index) => (
        <i key={index} />
      ))}
    </div>
  );
}

export function Spinner({ size = 16, className }: { size?: number; className?: string }) {
  return (
    <Loader2
      size={size}
      className={cx("animate-spin", className)}
      style={{ color: "var(--muted)" }}
    />
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "default" | "primary" | "ghost" | "danger";
  icon?: ReactNode;
  loading?: boolean;
  size?: "sm" | "md";
};

export function Button({
  variant = "default",
  icon,
  loading,
  size = "md",
  className,
  children,
  disabled,
  ...rest
}: ButtonProps) {
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={cx(
        "btn",
        `btn-${variant}`,
        size === "sm" && "!px-2 !py-1.5 !text-[12px]",
        className,
      )}
    >
      {loading ? <Spinner size={14} /> : icon}
      {children}
    </button>
  );
}

export function IconButton({
  icon,
  title,
  onClick,
  active,
  className,
}: {
  icon: ReactNode;
  title?: string;
  onClick?: (event: React.MouseEvent) => void;
  active?: boolean;
  className?: string;
}) {
  return (
    <button
      title={title}
      onClick={onClick}
      className={cx("icon-btn", active && "!text-[var(--accent)]", className)}
      style={active ? { background: "var(--accent-weak)" } : undefined}
    >
      {icon}
    </button>
  );
}

export function Modal({
  title,
  subtitle,
  children,
  footer,
  onClose,
  width = 520,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
  width?: number;
}) {
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-6">
      <div
        className="absolute inset-0 animate-fade"
        style={{ background: "rgba(2,6,12,0.52)", backdropFilter: "blur(3px)" }}
        onMouseDown={onClose}
      />
      <div
        className="glass-strong animate-pop relative flex max-h-[86vh] w-full flex-col overflow-hidden rounded-2xl"
        style={{ maxWidth: width }}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div
          className="flex items-start justify-between gap-4 px-5 pt-4 pb-3"
          style={{ borderBottom: "1px solid var(--border)" }}
        >
          <div className="min-w-0">
            <div className="truncate text-[15px] font-semibold">{title}</div>
            {subtitle ? (
              <div className="mt-0.5 truncate text-[12px]" style={{ color: "var(--muted)" }}>
                {subtitle}
              </div>
            ) : null}
          </div>
          <IconButton icon={<X size={16} />} onClick={onClose} title="关闭" />
        </div>
        <div className="min-h-0 flex-1 overflow-auto px-5 py-4">{children}</div>
        {footer ? (
          <div
            className="flex items-center justify-end gap-2 px-5 py-3"
            style={{ borderTop: "1px solid var(--border)" }}
          >
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <div className="mb-1.5 flex items-center justify-between gap-3">
        <span className="text-[12px] font-medium" style={{ color: "var(--muted)" }}>
          {label}
        </span>
        {hint ? (
          <span className="text-[11px]" style={{ color: "var(--muted)" }}>
            {hint}
          </span>
        ) : null}
      </div>
      {children}
    </label>
  );
}

export function TextInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cx("field", props.className)} />;
}

export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...props}
      className={cx("field appearance-none pr-7", props.className)}
      style={{
        backgroundImage:
          "linear-gradient(45deg, transparent 50%, var(--muted) 50%), linear-gradient(135deg, var(--muted) 50%, transparent 50%)",
        backgroundPosition: "calc(100% - 15px) 52%, calc(100% - 10px) 52%",
        backgroundSize: "5px 5px, 5px 5px",
        backgroundRepeat: "no-repeat",
        ...props.style,
      }}
    />
  );
}

export function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label?: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className="flex items-center gap-2.5 text-[13px]"
    >
      <span
        className="relative inline-flex h-[22px] w-[38px] shrink-0 items-center rounded-full transition-colors"
        style={{
          background: checked ? "var(--accent)" : "color-mix(in srgb, var(--muted) 30%, transparent)",
        }}
      >
        <span
          className="absolute h-[18px] w-[18px] rounded-full bg-white transition-transform"
          style={{
            transform: `translateX(${checked ? 18 : 3}px)`,
            boxShadow: "0 1px 3px rgba(0,0,0,0.28)",
          }}
        />
      </span>
      {label}
    </button>
  );
}

export function ProgressBar({
  value,
  total,
  className,
}: {
  value: number;
  total: number;
  className?: string;
}) {
  const percent = total > 0 ? Math.min(100, Math.max(0, (value / total) * 100)) : 0;
  return (
    <div
      className={cx("h-1 w-full overflow-hidden rounded-full", className)}
      style={{ background: "color-mix(in srgb, var(--muted) 22%, transparent)" }}
    >
      <div
        className="h-full rounded-full transition-[width] duration-200"
        style={{
          width: `${percent}%`,
          background: "var(--grad)",
        }}
      />
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  desc,
  action,
}: {
  icon: ReactNode;
  title: string;
  desc?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-6 py-16 text-center">
      <div
        className="flex h-14 w-14 items-center justify-center rounded-2xl"
        style={{
          background: "var(--accent-weak)",
          color: "var(--accent-strong)",
          border: "1px solid var(--border)",
        }}
      >
        {icon}
      </div>
      <div className="text-[14px] font-medium">{title}</div>
      {desc ? (
        <div className="max-w-sm text-[12px] leading-relaxed" style={{ color: "var(--muted)" }}>
          {desc}
        </div>
      ) : null}
      {action}
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  className,
}: {
  value: T;
  options: Array<{ value: T; label: ReactNode; title?: string }>;
  onChange: (next: T) => void;
  className?: string;
}) {
  return (
    <div
      className={cx("flex items-center gap-0.5 rounded-[9px] p-0.5", className)}
      style={{ border: "1px solid var(--border)" }}
    >
      {options.map((option) => (
        <button
          key={option.value}
          title={option.title}
          onClick={() => onChange(option.value)}
          className="flex h-[26px] min-w-[30px] items-center justify-center gap-1 rounded-[7px] px-2 text-[11.5px] transition-colors"
          style={
            value === option.value
              ? { background: "var(--row-active)", color: "var(--text)" }
              : { color: "var(--muted-2)" }
          }
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export interface MenuItem {
  label: string;
  icon?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  divider?: boolean;
  shortcut?: string;
  onClick?: () => void;
}

export function ContextMenu({
  x,
  y,
  items,
  onClose,
}: {
  x: number;
  y: number;
  items: MenuItem[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const rect = element.getBoundingClientRect();
    setPos({
      x: Math.min(x, window.innerWidth - rect.width - 8),
      y: Math.min(y, window.innerHeight - rect.height - 8),
    });
  }, [x, y]);

  useEffect(() => {
    const close = () => onClose();
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("mousedown", close);
    window.addEventListener("blur", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("blur", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  return createPortal(
    <div
      ref={ref}
      className="glass-strong animate-pop fixed z-[120] w-[220px] overflow-hidden rounded-xl p-1.5"
      style={{ left: pos.x, top: pos.y }}
      onMouseDown={(event) => event.stopPropagation()}
    >
      {items.map((item, index) =>
        item.divider ? (
          <div key={`d${index}`} className="my-1" style={{ borderTop: "1px solid var(--border)" }} />
        ) : (
          <button
            key={`${item.label}-${index}`}
            disabled={item.disabled}
            className={cx("menu-item", item.danger && "danger")}
            style={item.disabled ? { opacity: 0.42 } : undefined}
            onClick={() => {
              onClose();
              item.onClick?.();
            }}
          >
            <span className="flex w-4 justify-center">{item.icon}</span>
            <span className="flex-1 truncate">{item.label}</span>
            {item.shortcut ? (
              <span className="text-[11px]" style={{ color: "var(--muted)" }}>
                {item.shortcut}
              </span>
            ) : null}
          </button>
        ),
      )}
    </div>,
    document.body,
  );
}

type ToastKind = "success" | "error" | "info" | "busy";
interface ToastItem {
  id: number;
  kind: ToastKind;
  text: string;
}

type Settle = (result?: { kind: "success" | "error"; text: string }) => void;

const ToastContext = createContext<{
  push: (kind: Exclude<ToastKind, "busy">, text: string) => void;
  busy: (text: string) => Settle;
}>({ push: () => {}, busy: () => () => {} });

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const counter = useRef(0);
  const timers = useRef(new Map<number, number>());

  const schedule = useCallback((id: number, ms: number) => {
    window.clearTimeout(timers.current.get(id));
    timers.current.set(
      id,
      window.setTimeout(() => {
        timers.current.delete(id);
        setItems((prev) => prev.filter((item) => item.id !== id));
      }, ms),
    );
  }, []);

  const push = useCallback(
    (kind: Exclude<ToastKind, "busy">, text: string) => {
      const id = ++counter.current;
      setItems((prev) => [...prev.slice(-3), { id, kind, text }]);
      schedule(id, kind === "error" ? 5600 : 3400);
    },
    [schedule],
  );

  /** 请求进行中的占位提示：返回的函数用来把它变成成功/失败，或直接收起 */
  const busy = useCallback(
    (text: string) => {
      const id = ++counter.current;
      setItems((prev) => [...prev.slice(-3), { id, kind: "busy", text }]);
      return (result?: { kind: "success" | "error"; text: string }) => {
        if (!result) {
          setItems((prev) => prev.filter((item) => item.id !== id));
          return;
        }
        setItems((prev) =>
          prev.map((item) => (item.id === id ? { ...item, kind: result.kind, text: result.text } : item)),
        );
        schedule(id, result.kind === "error" ? 5600 : 2600);
      };
    },
    [schedule],
  );

  const value = useMemo(() => ({ push, busy }), [push, busy]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed right-4 bottom-4 z-[110] flex w-[318px] flex-col items-stretch gap-2">
        {items.map((item) => {
          const tint =
            item.kind === "success"
              ? "var(--ok)"
              : item.kind === "error"
                ? "var(--danger)"
                : item.kind === "busy"
                  ? "var(--accent)"
                  : "var(--cyan)";
          return (
            <div
              key={item.id}
              className="glass-strong animate-toast flex items-start gap-2.5 rounded-[13px] px-3 py-2.5 text-[12.5px] leading-[1.45]"
              style={{ boxShadow: "var(--shadow)", borderColor: `color-mix(in srgb, ${tint} 32%, var(--border))` }}
            >
              <span
                className="mt-0.5 flex h-[19px] w-[19px] shrink-0 items-center justify-center rounded-full"
                style={{ background: `color-mix(in srgb, ${tint} 20%, transparent)` }}
              >
                {item.kind === "success" ? (
                  <CheckCircle2 size={13} style={{ color: tint }} />
                ) : item.kind === "error" ? (
                  <AlertTriangle size={13} style={{ color: tint }} />
                ) : item.kind === "busy" ? (
                  <Loader2 size={13} className="animate-spin" style={{ color: tint }} />
                ) : (
                  <Info size={13} style={{ color: tint }} />
                )}
              </span>
              <span className="min-w-0 flex-1 break-words pt-px">{item.text}</span>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}

export function SwitchRow({
  label,
  checked,
  onChange,
}: {
  label: ReactNode;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div
      className="flex items-center justify-between rounded-xl px-3 py-2"
      style={{ background: "var(--row-hover)" }}
    >
      <span className="text-[12.5px]">{label}</span>
      <Toggle checked={checked} onChange={onChange} />
    </div>
  );
}
