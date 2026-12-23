import { execFileSync } from "node:child_process";

// 发布前校验草稿 Release 的 latest.json：三个桌面平台齐全，签名非空，引用资产已上传
const repo = process.env.GITHUB_REPOSITORY;
const tag = process.env.GITHUB_REF_NAME;
const version = tag?.replace(/^v/, "");

if (!repo || !tag) {
  console.error("缺少 GITHUB_REPOSITORY / GITHUB_REF_NAME");
  process.exit(1);
}

const gh = (...args) =>
  execFileSync("gh", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

const release = JSON.parse(gh("api", `repos/${repo}/releases/tags/${tag}`));
if (!release.draft) {
  console.error(`Release ${tag} 不是草稿，拒绝继续校验/覆盖`);
  process.exit(1);
}

const assets = new Map(release.assets.map((asset) => [asset.name, asset]));
const latest = assets.get("latest.json");
if (!latest) {
  console.error(`Release ${tag} 缺少 latest.json`);
  process.exit(1);
}

const manifest = JSON.parse(
  gh("api", "-H", "Accept: application/octet-stream", `repos/${repo}/releases/assets/${latest.id}`),
);
const required = ["darwin-aarch64", "darwin-x86_64", "windows-x86_64"];
const problems = [];

if (manifest.version !== version) {
  problems.push(`latest.json 版本 ${manifest.version} 与标签 ${tag} 不一致`);
}
for (const platform of required) {
  const entry = manifest.platforms?.[platform];
  if (!entry?.url || !entry?.signature) {
    problems.push(`latest.json 缺少 ${platform} 的 url 或 signature`);
    continue;
  }
  const url = new URL(entry.url);
  // tauri-action 目前写的是 GitHub API 资产地址（.../releases/assets/{id}），
  // 旧格式则是 .../releases/download/{tag}/{文件名}，两种都校验
  const assetId = url.pathname.match(/\/releases\/assets\/(\d+)$/)?.[1];
  if (assetId) {
    if (!release.assets.some((asset) => String(asset.id) === assetId)) {
      problems.push(`${platform} 引用的资产 id ${assetId} 未上传到 Release`);
    }
    continue;
  }
  const name = decodeURIComponent(url.pathname.split("/").pop() ?? "");
  if (!assets.has(name)) {
    problems.push(`${platform} 引用的更新包 ${name} 未上传到 Release`);
  }
}

if (problems.length > 0) {
  console.error(problems.map((problem) => `- ${problem}`).join("\n"));
  process.exit(1);
}

console.log(`latest.json 校验通过（v${version}）：${required.join(", ")}`);
for (const name of [...assets.keys()].sort()) console.log(` - ${name}`);
