import fs from "node:fs";

// Release 工作流第一步：校验标签与版本一致，并确认更新签名所需配置已就绪
const tag = process.env.GITHUB_REF_NAME ?? "";
const version = JSON.parse(fs.readFileSync("package.json", "utf8")).version;
const config = JSON.parse(fs.readFileSync("src-tauri/tauri.conf.json", "utf8"));
const cargoVersion = fs
  .readFileSync("src-tauri/Cargo.toml", "utf8")
  .match(/^version\s*=\s*"([^"]+)"/m)?.[1];
const placeholder = "__TAURI_UPDATER_PUBLIC_KEY__";
const errors = [];

if (config.version !== version || cargoVersion !== version) {
  errors.push(
    `版本不一致：package.json=${version}，tauri.conf.json=${config.version}，Cargo.toml=${cargoVersion}`,
  );
}
if (tag !== `v${version}`) {
  errors.push(`标签 ${tag || "(空)"} 与版本 ${version} 不一致，应为 v${version}`);
}
if (!process.env.TAURI_SIGNING_PRIVATE_KEY?.trim()) {
  errors.push("缺少 Repository secret TAURI_SIGNING_PRIVATE_KEY（Tauri updater 私钥）");
}
const pubkey = config.plugins?.updater?.pubkey?.trim() ?? "";
const decodedPubkey = Buffer.from(pubkey, "base64").toString("utf8");
if (
  !pubkey ||
  pubkey === placeholder ||
  !decodedPubkey.startsWith("untrusted comment: minisign public key:")
) {
  errors.push("src-tauri/tauri.conf.json 的 plugins.updater.pubkey 未配置或不是有效的 minisign 公钥");
}
if (errors.length > 0) {
  console.error(errors.map((error) => `- ${error}`).join("\n"));
  process.exit(1);
}
console.log(`版本 ${version}、标签 ${tag} 与更新签名配置校验通过`);
