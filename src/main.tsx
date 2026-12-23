import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";

// Windows 用系统标题栏，界面不再为 macOS 红绿灯留顶部空间
document.documentElement.dataset.os = /Windows/i.test(navigator.userAgent) ? "windows" : "macos";
document.documentElement.dataset.theme = window.matchMedia("(prefers-color-scheme: dark)").matches
  ? "dark"
  : "light";

createRoot(document.getElementById("root")!).render(<App />);
