use crate::auth;
use crate::oss::OssClient;
use crate::transfer::AppState;
use crate::types::*;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{Manager, State};

fn client(state: &AppState, account: &str) -> Result<std::sync::Arc<OssClient>, String> {
    state.oss_client(account)
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

async fn walk_prefix(
    client: &OssClient,
    bucket: &str,
    prefix: &str,
) -> Result<Vec<ObjectEntry>, String> {
    let mut out = Vec::new();
    let mut token = String::new();
    loop {
        let page = client.list_objects(bucket, prefix, &token, false).await?;
        out.extend(page.entries);
        if !page.truncated || page.next_token.is_empty() {
            break;
        }
        token = page.next_token;
    }
    Ok(out)
}

fn unique_dest(dir: &Path, name: &str) -> PathBuf {
    let candidate = dir.join(name);
    if !candidate.exists() {
        return candidate;
    }
    let path = Path::new(name);
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| name.to_string());
    let ext = path
        .extension()
        .map(|s| format!(".{}", s.to_string_lossy()))
        .unwrap_or_default();
    for index in 1..10_000 {
        let next = dir.join(format!("{stem} ({index}){ext}"));
        if !next.exists() {
            return next;
        }
    }
    candidate
}

// ---------------- accounts ----------------

#[tauri::command]
pub fn accounts_list(state: State<'_, Arc<AppState>>) -> Vec<AccountMeta> {
    state.accounts.list()
}

#[tauri::command]
pub async fn login(
    state: State<'_, Arc<AppState>>,
    input: AccountInput,
) -> Result<Vec<BucketInfo>, String> {
    let secret = if input.secret.trim().is_empty() {
        auth::get_secret(&input.id)?
    } else {
        input.secret.trim().to_string()
    };
    let probe = OssClient::new(&input.id, &secret, &input.region, &input.endpoint)?;
    let buckets = probe.list_buckets().await?;

    let mut stored = input.clone();
    stored.secret = secret;
    let meta = state.accounts.save(&stored)?;

    state.invalidate_client(&meta.id);
    let mut settings = state.settings_snapshot();
    settings.last_account = meta.id;
    state.save_settings(&settings);
    Ok(buckets)
}

#[tauri::command]
pub fn account_remove(state: State<'_, Arc<AppState>>, id: String) -> Result<(), String> {
    state.accounts.delete(&id)?;
    state.invalidate_client(&id);
    let mut settings = state.settings_snapshot();
    if settings.last_account == id {
        settings.last_account = String::new();
        state.save_settings(&settings);
    }
    Ok(())
}

// ---------------- buckets ----------------

#[tauri::command]
pub async fn buckets_list(
    state: State<'_, Arc<AppState>>,
    account: String,
) -> Result<Vec<BucketInfo>, String> {
    let mut buckets = client(&state, &account)?.list_buckets().await?;
    buckets.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(buckets)
}

// ---------------- objects ----------------

#[tauri::command]
pub async fn objects_list(
    state: State<'_, Arc<AppState>>,
    account: String,
    bucket: String,
    prefix: String,
    token: String,
) -> Result<ListResult, String> {
    client(&state, &account)?
        .list_objects(&bucket, &prefix, &token, true)
        .await
}

#[tauri::command]
pub async fn object_meta(
    state: State<'_, Arc<AppState>>,
    account: String,
    bucket: String,
    key: String,
) -> Result<ObjectMeta, String> {
    client(&state, &account)?.head_object(&bucket, &key).await
}

#[tauri::command]
pub async fn folder_create(
    state: State<'_, Arc<AppState>>,
    account: String,
    bucket: String,
    prefix: String,
) -> Result<(), String> {
    client(&state, &account)?.create_dir(&bucket, &prefix).await
}

#[tauri::command]
pub async fn objects_delete(
    state: State<'_, Arc<AppState>>,
    account: String,
    bucket: String,
    keys: Vec<String>,
) -> Result<(), String> {
    let client = client(&state, &account)?;
    // 先把要删的 key 收集齐（目录要展开），再用批量删除接口：一次请求最多 1000 个
    let mut targets: Vec<String> = Vec::new();
    for key in keys {
        if key.ends_with('/') {
            targets.extend(walk_prefix(&client, &bucket, &key).await?.into_iter().map(|e| e.key));
            targets.push(key);
        } else {
            targets.push(key);
        }
    }
    for chunk in targets.chunks(1000) {
        client.delete_objects(&bucket, chunk).await?;
    }
    Ok(())
}

#[tauri::command]
pub async fn object_rename(
    state: State<'_, Arc<AppState>>,
    account: String,
    bucket: String,
    key: String,
    new_name: String,
) -> Result<(), String> {
    let new_name = new_name.trim();
    if new_name.is_empty() || new_name.contains('/') {
        return Err("名称不能为空且不能包含 /".into());
    }
    let client = client(&state, &account)?;
    let parent = match key.rfind('/') {
        Some(index) => &key[..=index],
        None => "",
    };
    let dest = format!("{parent}{new_name}");
    if dest == key {
        return Ok(());
    }
    client
        .copy_object(&bucket, &key, &bucket, &dest, None, None)
        .await?;
    client.delete_object(&bucket, &key).await
}

#[tauri::command]
pub async fn object_backup(
    state: State<'_, Arc<AppState>>,
    account: String,
    bucket: String,
    key: String,
) -> Result<String, String> {
    let client = client(&state, &account)?;
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S").to_string();
    let mut dest = format!("{key}.bak.{stamp}");
    let mut index = 1;
    while client.object_exists(&bucket, &dest).await? {
        index += 1;
        dest = format!("{key}.bak.{stamp}-{index}");
    }
    client
        .copy_object(&bucket, &key, &bucket, &dest, None, None)
        .await?;
    Ok(dest)
}

#[tauri::command]
pub async fn objects_copy(
    state: State<'_, Arc<AppState>>,
    account: String,
    src_bucket: String,
    src_keys: Vec<String>,
    dst_bucket: String,
    dst_prefix: String,
    is_move: bool,
) -> Result<usize, String> {
    let client = client(&state, &account)?;
    let mut copied = 0;
    for key in src_keys {
        if key.ends_with('/') {
            let entries = walk_prefix(&client, &src_bucket, &key).await?;
            if entries.is_empty() {
                let name = key.trim_end_matches('/').rsplit('/').next().unwrap_or("");
                client
                    .create_dir(&dst_bucket, &format!("{dst_prefix}{name}/"))
                    .await?;
            }
            for entry in entries {
                let relative = entry.key.strip_prefix(key.as_str()).unwrap_or(&entry.key);
                let dest = format!("{}{}{}", dst_prefix, key.trim_end_matches('/').rsplit('/').next().unwrap_or(""), "/");
                let dest_key = format!("{dest}{relative}");
                client
                    .copy_object(&src_bucket, &entry.key, &dst_bucket, &dest_key, None, None)
                    .await?;
                copied += 1;
                if is_move {
                    client.delete_object(&src_bucket, &entry.key).await?;
                }
            }
            if is_move {
                client.delete_object(&src_bucket, &key).await?;
            }
        } else {
            let name = key.rsplit('/').next().unwrap_or("");
            let dest_key = format!("{dst_prefix}{name}");
            client
                .copy_object(&src_bucket, &key, &dst_bucket, &dest_key, None, None)
                .await?;
            copied += 1;
            if is_move {
                client.delete_object(&src_bucket, &key).await?;
            }
        }
    }
    Ok(copied)
}

#[tauri::command]
pub async fn share_info(
    state: State<'_, Arc<AppState>>,
    account: String,
    bucket: String,
    key: String,
    expires: u64,
) -> Result<ShareInfo, String> {
    client(&state, &account)?
        .share_info(&bucket, &key, expires)
        .await
}

#[tauri::command]
pub fn open_url(url: String) -> Result<(), String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("只支持 http(s) 链接".into());
    }
    tauri_plugin_opener::open_url(&url, None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn object_text(
    state: State<'_, Arc<AppState>>,
    account: String,
    bucket: String,
    key: String,
    limit: usize,
) -> Result<String, String> {
    let client = client(&state, &account)?;
    let limit = limit.clamp(1024, 4 * 1024 * 1024) as u64;
    let resp = client
        .get(&bucket, &key, Some((0, Some(limit - 1))))
        .await?;
    let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
    Ok(String::from_utf8_lossy(&bytes).to_string())
}

// ---------------- transfers ----------------

#[tauri::command]
pub fn transfers_list(state: State<'_, Arc<AppState>>) -> Vec<TransferTask> {
    state.task_list()
}

#[tauri::command]
pub fn upload_paths(
    state: State<'_, Arc<AppState>>,
    account: String,
    bucket: String,
    prefix: String,
    paths: Vec<String>,
) -> Result<usize, String> {
    state.enqueue_upload(&account, &bucket, &prefix, paths)
}

#[tauri::command]
pub async fn download_objects(
    state: State<'_, Arc<AppState>>,
    account: String,
    bucket: String,
    keys: Vec<String>,
    dest_dir: String,
) -> Result<usize, String> {
    let client = client(&state, &account)?;
    let dest = PathBuf::from(&dest_dir);
    std::fs::create_dir_all(&dest).map_err(|e| format!("创建下载目录失败: {e}"))?;
    let mut items: Vec<(String, String, i64)> = Vec::new();

    for key in keys {
        if key.ends_with('/') {
            let root_name = key.trim_end_matches('/').rsplit('/').next().unwrap_or("folder");
            let entries = walk_prefix(&client, &bucket, &key).await?;
            if entries.is_empty() {
                std::fs::create_dir_all(dest.join(root_name)).ok();
                continue;
            }
            let root = unique_dest(&dest, root_name);
            for entry in entries {
                if entry.is_dir {
                    continue;
                }
                let relative = entry.key.strip_prefix(key.as_str()).unwrap_or(&entry.key);
                let local = root.join(relative);
                if let Some(parent) = local.parent() {
                    std::fs::create_dir_all(parent).ok();
                }
                items.push((entry.key.clone(), local.to_string_lossy().to_string(), entry.size));
            }
        } else {
            let name = key.rsplit('/').next().unwrap_or("object");
            let local = unique_dest(&dest, name);
            let size = client.head_object(&bucket, &key).await.map(|m| m.size).unwrap_or(0);
            items.push((key.clone(), local.to_string_lossy().to_string(), size));
        }
    }

    let count = items.len();
    state.enqueue_download(&account, &bucket, items);
    Ok(count)
}

#[tauri::command]
pub fn transfer_pause(state: State<'_, Arc<AppState>>, id: String) {
    state.pause(&id)
}

#[tauri::command]
pub fn transfer_resume(state: State<'_, Arc<AppState>>, id: String) {
    state.resume(&id)
}

#[tauri::command]
pub fn transfer_cancel(state: State<'_, Arc<AppState>>, id: String) {
    state.cancel(&id)
}

#[tauri::command]
pub fn transfer_remove(state: State<'_, Arc<AppState>>, id: String) {
    state.remove(&id)
}

#[tauri::command]
pub fn transfers_clear_finished(state: State<'_, Arc<AppState>>) {
    state.clear_finished()
}

// ---------------- settings & misc ----------------

#[tauri::command]
pub fn settings_get(state: State<'_, Arc<AppState>>) -> Settings {
    state.settings_snapshot()
}

#[tauri::command]
pub fn settings_save(state: State<'_, Arc<AppState>>, settings: Settings) {
    state.save_settings(&settings);
}

#[tauri::command]
pub fn bookmarks_list(state: State<'_, Arc<AppState>>) -> Vec<Bookmark> {
    state.bookmarks_snapshot()
}

#[tauri::command]
pub fn bookmark_add(
    state: State<'_, Arc<AppState>>,
    label: String,
    bucket: String,
    prefix: String,
) -> Result<Bookmark, String> {
    let bookmark = Bookmark {
        id: uuid::Uuid::new_v4().to_string(),
        label: if label.trim().is_empty() {
            format!("{bucket}/{prefix}")
        } else {
            label.trim().to_string()
        },
        bucket,
        prefix,
        group: String::new(),
    };
    {
        let mut list = state.bookmarks.lock().unwrap();
        if list
            .iter()
            .any(|b| b.bucket == bookmark.bucket && b.prefix == bookmark.prefix)
        {
            return Err("该路径已在书签中".into());
        }
        list.push(bookmark.clone());
    }
    state.save_bookmarks();
    Ok(bookmark)
}

#[tauri::command]
pub fn bookmark_rename(
    state: State<'_, Arc<AppState>>,
    id: String,
    label: String,
) -> Result<(), String> {
    let label = label.trim().to_string();
    if label.is_empty() {
        return Err("名称不能为空".into());
    }
    {
        let mut list = state.bookmarks.lock().unwrap();
        let item = list
            .iter_mut()
            .find(|b| b.id == id)
            .ok_or_else(|| "收藏不存在".to_string())?;
        item.label = label;
    }
    state.save_bookmarks();
    Ok(())
}

#[tauri::command]
pub fn groups_list(state: State<'_, Arc<AppState>>) -> Vec<FavoriteGroup> {
    state.groups_snapshot()
}

#[tauri::command]
pub fn group_create(
    state: State<'_, Arc<AppState>>,
    label: String,
) -> Result<FavoriteGroup, String> {
    let label = label.trim().to_string();
    if label.is_empty() {
        return Err("分组名称不能为空".into());
    }
    let group = FavoriteGroup {
        id: uuid::Uuid::new_v4().to_string(),
        label,
    };
    state.favorite_groups.lock().unwrap().push(group.clone());
    state.save_groups();
    Ok(group)
}

#[tauri::command]
pub fn group_rename(
    state: State<'_, Arc<AppState>>,
    id: String,
    label: String,
) -> Result<(), String> {
    let label = label.trim().to_string();
    if label.is_empty() {
        return Err("分组名称不能为空".into());
    }
    {
        let mut groups = state.favorite_groups.lock().unwrap();
        let group = groups
            .iter_mut()
            .find(|g| g.id == id)
            .ok_or_else(|| "分组不存在".to_string())?;
        group.label = label;
    }
    state.save_groups();
    Ok(())
}

/// 删除分组：分组里的收藏不删，退回"未分组"
#[tauri::command]
pub fn group_delete(state: State<'_, Arc<AppState>>, id: String) {
    state.favorite_groups.lock().unwrap().retain(|g| g.id != id);
    {
        let mut list = state.bookmarks.lock().unwrap();
        for item in list.iter_mut() {
            if item.group == id {
                item.group.clear();
            }
        }
    }
    state.save_groups();
    state.save_bookmarks();
}

#[tauri::command]
pub fn bookmark_set_group(
    state: State<'_, Arc<AppState>>,
    id: String,
    group: String,
) -> Result<(), String> {
    if !group.is_empty() && !state.favorite_groups.lock().unwrap().iter().any(|g| g.id == group) {
        return Err("分组不存在".into());
    }
    {
        let mut list = state.bookmarks.lock().unwrap();
        let item = list
            .iter_mut()
            .find(|b| b.id == id)
            .ok_or_else(|| "收藏不存在".to_string())?;
        item.group = group;
    }
    state.save_bookmarks();
    Ok(())
}

#[tauri::command]
pub fn bookmark_remove(state: State<'_, Arc<AppState>>, id: String) {
    state.bookmarks.lock().unwrap().retain(|b| b.id != id);
    state.save_bookmarks();
}

#[tauri::command]
pub fn app_info(app: tauri::AppHandle, state: State<'_, Arc<AppState>>) -> AppInfo {
    let data_dir = state.dir.to_string_lossy().to_string();
    let _ = app;
    AppInfo {
        version: env!("CARGO_PKG_VERSION").to_string(),
        data_dir,
        native: true,
    }
}

#[tauri::command]
pub fn default_download_dir(app: tauri::AppHandle) -> String {
    app.path()
        .download_dir()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|_| std::env::current_dir().unwrap_or_default().to_string_lossy().to_string())
}

#[tauri::command]
pub fn reveal(path: String) -> Result<(), String> {
    tauri_plugin_opener::reveal_item_in_dir(path).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn now() -> i64 {
    now_ms()
}

#[tauri::command]
pub async fn drag_out(
    app: tauri::AppHandle,
    state: State<'_, Arc<AppState>>,
    account: String,
    bucket: String,
    key: String,
) -> Result<String, String> {
    let name = key.rsplit('/').next().unwrap_or("object").to_string();
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("drag")
        .join(&bucket);
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|e| format!("创建缓存目录失败: {e}"))?;
    let dest = dir.join(&name);
    let client = client(&state, &account)?;
    let size = client
        .head_object(&bucket, &key)
        .await
        .map(|meta| meta.size as u64)
        .unwrap_or(0);
    if let Ok(meta) = tokio::fs::metadata(&dest).await {
        if size > 0 && meta.len() == size {
            return Ok(dest.to_string_lossy().to_string());
        }
    }
    // ponytail: whole-file buffer for drag previews; stream it if very large files need dragging.
    let resp = client.get(&bucket, &key, None).await?;
    let bytes = resp.bytes().await.map_err(|e| format!("下载失败: {e}"))?;
    tokio::fs::write(&dest, &bytes)
        .await
        .map_err(|e| format!("写入缓存失败: {e}"))?;
    Ok(dest.to_string_lossy().to_string())
}
