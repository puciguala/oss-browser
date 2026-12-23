// Windows 使用系统标题栏与 Ctrl 快捷键，macOS 保留无边框标题栏与 ⌘
export const isWindows = /Windows/i.test(navigator.userAgent);
export const modKey = isWindows ? "Ctrl+" : "⌘";
