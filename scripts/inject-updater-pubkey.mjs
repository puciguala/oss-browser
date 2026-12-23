import fs from "node:fs";

// CI 构建前把 GitHub Actions Variable 中的 updater 公钥写入本次构建的配置（不提交回仓库）
const configPath = "src-tauri/tauri.conf.json";
const placeholder = "__TAURI_UPDATER_PUBLIC_KEY__";
const pubkey = (process.env.TAURI_UPDATER_PUBLIC_KEY ?? "").trim();
const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
const updater = config.plugins?.updater;

if (!updater) {
  console.error("src-tauri/tauri.conf.json 缺少 plugins.updater 配置");
  process.exit(1);
}
if (updater.pubkey !== placeholder) {
  console.log("tauri.conf.json 已写入 updater 公钥，跳过注入");
  process.exit(0);
}
if (!pubkey || pubkey === placeholder) {
  console.error(
    "缺少更新公钥：在 GitHub 仓库 Settings → Secrets and variables → Actions → Variables 添加 " +
      "TAURI_UPDATER_PUBLIC_KEY（值为 updater 公钥 .key.pub 的内容），或直接把公钥写入 " +
      "src-tauri/tauri.conf.json 的 plugins.updater.pubkey。",
  );
  process.exit(1);
}
updater.pubkey = pubkey;
fs.writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n");
console.log("已将 TAURI_UPDATER_PUBLIC_KEY 注入本次构建配置");
