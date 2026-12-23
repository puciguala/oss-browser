import { execFileSync } from "node:child_process";

// 发布前校验草稿 Release 的 latest.json：三个桌面平台齐全，签名非空，引用资产已上传
const repo = process.env.GITHUB_REPOSITORY;
const tag = process.env.GITHUB_REF_NAME;
const version = tag?.replace(/^v/, "");

const fail = (message) => {
  console.error(`::error::${message}`);
  process.exit(1);
};

if (!repo || !tag) {
  fail("缺少 GITHUB_REPOSITORY / GITHUB_REF_NAME");
}

const gh = (...args) =>
  execFileSync("gh", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

// 草稿 Release 不能通过 /releases/tags/{tag} 读取（会 404），只能从 Release 列表里找
const listAll = (path, key) => {
  const items = [];
  for (let page = 1; ; page++) {
    const batch = JSON.parse(gh("api", `repos/${repo}/${path}?per_page=100&page=${page}`));
    if (!Array.isArray(batch)) fail(`读取 ${key} 失败：返回的不是数组`);
    items.push(...batch);
    if (batch.length < 100) return items;
  }
};

const release = listAll("releases", "Release 列表").find((item) => item.tag_name === tag);
if (!release) {
  fail(`未找到标签 ${tag} 对应的 Release（草稿应由 prepare 任务创建）`);
}
if (!release.draft) {
  fail(`Release ${tag} 不是草稿，拒绝继续校验/覆盖`);
}

const assetList = listAll(`releases/${release.id}/assets`, "Release 资产列表");
const assets = new Map(assetList.map((asset) => [asset.name, asset]));
const latest = assets.get("latest.json");
if (!latest) {
  fail(`Release ${tag} 缺少 latest.json`);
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
    if (!assetList.some((asset) => String(asset.id) === assetId)) {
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
  for (const problem of problems) console.error(`::error::${problem}`);
  process.exit(1);
}

console.log(`latest.json 校验通过（v${version}）：${required.join(", ")}`);
for (const name of [...assets.keys()].sort()) console.log(` - ${name}`);
