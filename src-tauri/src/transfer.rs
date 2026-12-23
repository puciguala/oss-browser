use crate::accounts::Accounts;
use crate::oss::OssClient;
use crate::store::{data_path, read_json, write_json};
use crate::types::*;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::AsyncWriteExt;
use tokio::sync::Semaphore;

/// 把拖入的路径（文件 / 目录可混排）展开成待上传的 (本地文件, 对象 key) 列表
fn expand_paths(paths: &[String], prefix: &str) -> Result<Vec<(PathBuf, String)>, String> {
    let mut jobs = Vec::new();
    let mut stack: Vec<(PathBuf, String)> = paths
        .iter()
        .map(|raw| (PathBuf::from(raw), prefix.to_string()))
        .collect();
    while let Some((path, dir_prefix)) = stack.pop() {
        let meta = std::fs::metadata(&path).map_err(|e| format!("{}: {e}", path.display()))?;
        let name = path
            .file_name()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_else(|| "unnamed".into());
        if meta.is_dir() {
            let child_prefix = format!("{dir_prefix}{name}/");
            if let Ok(read) = std::fs::read_dir(&path) {
                for entry in read.flatten() {
                    stack.push((entry.path(), child_prefix.clone()));
                }
            }
        } else {
            jobs.push((path, format!("{dir_prefix}{name}")));
        }
    }
    Ok(jobs)
}

/// 站点入口（.html/.htm）单独拎出来延后上传；两组内部都保持拖入顺序
fn split_web_entries(
    jobs: Vec<(PathBuf, String)>,
) -> (Vec<(PathBuf, String)>, Vec<(PathBuf, String)>) {
    jobs.into_iter()
        .partition(|(_, key)| !matches!(ext_of(key).as_str(), "html" | "htm"))
}

#[cfg(test)]
mod expand_tests {
    use super::expand_paths;

    #[test]
    fn expands_mixed_files_and_dirs() {
        let root = std::env::temp_dir().join(format!("ossb-expand-{}", uuid::Uuid::new_v4()));
        let nested = root.join("album/sub");
        std::fs::create_dir_all(&nested).unwrap();
        std::fs::write(root.join("a.txt"), "a").unwrap();
        std::fs::write(nested.join("b.txt"), "b").unwrap();

        let mut keys: Vec<String> = expand_paths(
            &[
                root.join("a.txt").to_string_lossy().to_string(),
                root.join("album").to_string_lossy().to_string(),
            ],
            "dir/",
        )
        .unwrap()
        .into_iter()
        .map(|(_, key)| key)
        .collect();
        keys.sort();
        assert_eq!(keys, vec!["dir/a.txt", "dir/album/sub/b.txt"]);

        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn batch_notification_waits_and_summarizes() {
        let task = |status: crate::types::TaskStatus, name: &str| crate::types::TransferTask {
            id: name.into(),
            kind: crate::types::TaskKind::Upload,
            account: "a".into(),
            bucket: "b".into(),
            key: name.into(),
            name: name.into(),
            local_path: String::new(),
            size: 1,
            transferred: 0,
            status,
            error: String::new(),
            speed: 0,
            created_at: 0,
            part_size: 1,
            upload_id: String::new(),
            parts: Vec::new(),
            batch: "batch".into(),
        };
        use crate::types::TaskStatus::*;

        // 还没跑完
        assert!(super::batch_notification(&[task(Done, "a"), task(Running, "b")]).is_none());

        // 全部完成
        let (title, body) = super::batch_notification(&[task(Done, "a"), task(Done, "b")]).unwrap();
        assert_eq!((title.as_str(), body.as_str()), ("上传完成", "2 个文件全部完成"));

        // 部分失败
        let (title, body) =
            super::batch_notification(&[task(Done, "a"), task(Failed, "b")]).unwrap();
        assert_eq!((title.as_str(), body.as_str()), ("上传完成，1 个失败", "2 个文件：1 个完成、1 个失败、0 个取消"));

        // 单文件保留文件名
        let (title, body) = super::batch_notification(&[task(Done, "index.html")]).unwrap();
        assert_eq!((title.as_str(), body.as_str()), ("传输完成", "index.html"));
    }

    #[test]
    fn separates_html_to_upload_last() {
        let jobs: Vec<(std::path::PathBuf, String)> = vec![
            ("index.html".into(), "site/index.html".to_string()),
            ("a.js".into(), "site/a.js".to_string()),
            ("about.htm".into(), "site/about.htm".to_string()),
            ("b.css".into(), "site/b.css".to_string()),
        ];
        let (rest, web) = super::split_web_entries(jobs);
        let keys = |v: &[(std::path::PathBuf, String)]| {
            v.iter().map(|(_, key)| key.clone()).collect::<Vec<_>>()
        };
        assert_eq!(keys(&rest), vec!["site/a.js", "site/b.css"]);
        assert_eq!(keys(&web), vec!["site/index.html", "site/about.htm"]);
    }
}

/// 一批任务全部结束后该弹什么通知；还有人没跑完就返回 None
fn batch_notification(tasks: &[TransferTask]) -> Option<(String, String)> {
    if tasks.is_empty() {
        return None;
    }
    let total = tasks.len();
    let done = tasks.iter().filter(|t| t.status == TaskStatus::Done).count();
    let failed = tasks.iter().filter(|t| t.status == TaskStatus::Failed).count();
    let canceled = tasks.iter().filter(|t| t.status == TaskStatus::Canceled).count();
    if done + failed + canceled < total {
        return None;
    }
    if total == 1 {
        let task = &tasks[0];
        return match task.status {
            TaskStatus::Done => Some(("传输完成".to_string(), task.name.clone())),
            TaskStatus::Failed => Some((
                "传输失败".to_string(),
                format!("{}: {}", task.name, task.error),
            )),
            _ => None,
        };
    }
    let verb = if tasks[0].kind == TaskKind::Upload {
        "上传"
    } else {
        "下载"
    };
    let title = if failed + canceled == 0 {
        format!("{verb}完成")
    } else if done == 0 {
        format!("{verb}失败")
    } else {
        format!("{verb}完成，{} 个失败", failed + canceled)
    };
    let body = if failed + canceled == 0 {
        format!("{total} 个文件全部完成")
    } else if done == 0 {
        format!("{total} 个文件全部失败")
    } else {
        format!("{total} 个文件：{done} 个完成、{failed} 个失败、{canceled} 个取消")
    };
    Some((title, body))
}

pub struct TaskCtl {
    pub pause: AtomicBool,
    pub cancel: AtomicBool,
}

impl Default for TaskCtl {
    fn default() -> Self {
        Self {
            pause: AtomicBool::new(false),
            cancel: AtomicBool::new(false),
        }
    }
}

pub struct TaskRecord {
    pub task: TransferTask,
    pub ctl: Arc<TaskCtl>,
}

pub enum TaskOutcome {
    Canceled,
    Failed(String),
}

pub struct AppState {
    pub app: AppHandle,
    pub dir: PathBuf,
    pub accounts: Accounts,
    pub settings: Mutex<Settings>,
    pub bookmarks: Mutex<Vec<Bookmark>>,
    pub favorite_groups: Mutex<Vec<FavoriteGroup>>,
    pub tasks: Mutex<Vec<TaskRecord>>,
    pub upload_sem: Mutex<Arc<Semaphore>>,
    pub download_sem: Mutex<Arc<Semaphore>>,
    clients: Mutex<HashMap<String, Arc<crate::oss::OssClient>>>,
    /// 已经发过汇总通知的批次，避免重复弹
    notified_batches: Mutex<HashSet<String>>,
    /// 还没把 .html 入队的批次：此时不能提前发"全部完成"
    pending_web: Mutex<HashSet<String>>,
    /// 任务列表有变更、等待落盘（合并写入，避免每次进度更新都重写整个 transfers.json）
    persist_dirty: AtomicBool,
}

impl AppState {
    pub fn new(app: AppHandle, dir: PathBuf) -> Arc<Self> {
        std::fs::create_dir_all(&dir).ok();
        let settings: Settings = read_json(&data_path(&dir, "settings.json"));
        let bookmarks: Vec<Bookmark> = read_json(&data_path(&dir, "bookmarks.json"));
        let favorite_groups: Vec<FavoriteGroup> = read_json(&data_path(&dir, "favorite-groups.json"));
        let mut tasks: Vec<TransferTask> = read_json(&data_path(&dir, "transfers.json"));
        for task in tasks.iter_mut() {
            // A task interrupted by app shutdown is resumed on launch.
            if matches!(task.status, TaskStatus::Running | TaskStatus::Queued) {
                task.status = TaskStatus::Queued;
                task.speed = 0;
            }
        }
        let records = tasks
            .into_iter()
            .map(|task| TaskRecord {
                task,
                ctl: Arc::new(TaskCtl::default()),
            })
            .collect();

        let state = Arc::new(Self {
            app,
            accounts: Accounts::new(dir.clone()),
            settings: Mutex::new(settings.clone()),
            bookmarks: Mutex::new(bookmarks),
            favorite_groups: Mutex::new(favorite_groups),
            tasks: Mutex::new(records),
            upload_sem: Mutex::new(Arc::new(Semaphore::new(settings.upload_concurrency.max(1)))),
            download_sem: Mutex::new(Arc::new(Semaphore::new(settings.download_concurrency.max(1)))),
            clients: Mutex::new(HashMap::new()),
            notified_batches: Mutex::new(HashSet::new()),
            pending_web: Mutex::new(HashSet::new()),
            persist_dirty: AtomicBool::new(false),
            dir,
        });
        // 400ms 合并落盘：进度/状态更新只置脏标记，由这个线程统一写文件
        let weak = Arc::downgrade(&state);
        std::thread::spawn(move || loop {
            std::thread::sleep(Duration::from_millis(400));
            let Some(state) = weak.upgrade() else { break };
            if state.persist_dirty.swap(false, Ordering::SeqCst) {
                state.persist();
            }
        });
        state
    }

    /// 账号的 OSS 客户端按账号复用，保住连接池与 TLS 会话，
    /// 否则每次命令都会重新握手，跨洋访问会明显变慢。
    pub fn oss_client(&self, id: &str) -> Result<Arc<crate::oss::OssClient>, String> {
        if let Some(cached) = self.clients.lock().unwrap().get(id) {
            return Ok(cached.clone());
        }
        let client = Arc::new(self.accounts.client(id)?);
        self.clients
            .lock()
            .unwrap()
            .insert(id.to_string(), client.clone());
        Ok(client)
    }

    pub fn invalidate_client(&self, id: &str) {
        self.clients.lock().unwrap().remove(id);
    }

    pub fn settings_snapshot(&self) -> Settings {
        self.settings.lock().unwrap().clone()
    }

    pub fn bookmarks_snapshot(&self) -> Vec<Bookmark> {
        self.bookmarks.lock().unwrap().clone()
    }

    pub fn save_settings(&self, next: &Settings) {
        *self.settings.lock().unwrap() = next.clone();
        write_json(&data_path(&self.dir, "settings.json"), next);
        if let Ok(mut sem) = self.upload_sem.lock() {
            *sem = Arc::new(Semaphore::new(next.upload_concurrency.max(1)));
        }
        if let Ok(mut sem) = self.download_sem.lock() {
            *sem = Arc::new(Semaphore::new(next.download_concurrency.max(1)));
        }
    }

    pub fn save_bookmarks(&self) {
        write_json(&data_path(&self.dir, "bookmarks.json"), &self.bookmarks_snapshot());
    }

    pub fn groups_snapshot(&self) -> Vec<FavoriteGroup> {
        self.favorite_groups.lock().unwrap().clone()
    }

    pub fn save_groups(&self) {
        write_json(
            &data_path(&self.dir, "favorite-groups.json"),
            &self.groups_snapshot(),
        );
    }

    pub fn task_list(&self) -> Vec<TransferTask> {
        self.tasks.lock().unwrap().iter().map(|r| r.task.clone()).collect()
    }

    fn persist(&self) {
        let tasks = self.task_list();
        write_json(&data_path(&self.dir, "transfers.json"), &tasks);
    }

    fn persist_soon(&self) {
        self.persist_dirty.store(true, Ordering::SeqCst);
    }

    /// 退出前把还没落盘的变更写掉
    pub fn flush_persist(&self) {
        if self.persist_dirty.swap(false, Ordering::SeqCst) {
            self.persist();
        }
    }

    fn publish(&self, task: &TransferTask) {
        let _ = self.app.emit("transfer://update", task.clone());
        self.sync_badge();
    }

    fn sync_badge(&self) {
        let active = self
            .tasks
            .lock()
            .unwrap()
            .iter()
            .filter(|r| matches!(r.task.status, TaskStatus::Running | TaskStatus::Queued))
            .count() as i64;
        if let Some(win) = self.app.get_webview_window("main") {
            let _ = win.set_badge_count(if active > 0 { Some(active) } else { None });
        }
    }

    fn update<F: FnOnce(&mut TransferTask)>(&self, id: &str, f: F) -> Option<TransferTask> {
        let snapshot = {
            let mut list = self.tasks.lock().unwrap();
            let rec = list.iter_mut().find(|r| r.task.id == id)?;
            f(&mut rec.task);
            rec.task.clone()
        };
        self.publish(&snapshot);
        self.persist_soon();
        Some(snapshot)
    }

    fn set_status(&self, id: &str, status: TaskStatus, error: &str) {
        let _ = self.update(id, |t| {
            t.status = status;
            t.error = error.to_string();
            if status != TaskStatus::Running {
                t.speed = 0;
            }
        });
    }

    fn progress_with_speed(&self, id: &str, transferred: i64, speed: i64) {
        let _ = self.update(id, |t| {
            t.transferred = transferred.max(0);
            t.speed = speed.max(0);
        });
    }

    fn progress(&self, id: &str, transferred: i64, size: i64) {
        let _ = self.update(id, |t| {
            t.transferred = transferred.max(0);
            t.size = if size > 0 { size } else { t.size };
        });
    }

    /// 入队上传。一批里的 .html/.htm（通常是站点入口）会等其余文件全部结束后再开始，
    /// 避免页面先于它依赖的资源可访问。
    pub fn enqueue_upload(
        self: &Arc<Self>,
        account: &str,
        bucket: &str,
        prefix: &str,
        paths: Vec<String>,
    ) -> Result<usize, String> {
        let jobs = expand_paths(&paths, prefix)?;
        let total = jobs.len();
        let batch = uuid::Uuid::new_v4().to_string();
        let (rest, web) = split_web_entries(jobs);
        if !web.is_empty() {
            // 这批还有页面没入队，先别急着发"全部完成"
            self.pending_web.lock().unwrap().insert(batch.clone());
        }
        let ids = self.enqueue_upload_jobs(account, bucket, &batch, rest)?;
        if web.is_empty() {
            return Ok(total);
        }
        let state = self.clone();
        let account = account.to_string();
        let bucket = bucket.to_string();
        tauri::async_runtime::spawn(async move {
            loop {
                let finished = {
                    let list = state.tasks.lock().unwrap();
                    ids.iter().all(|id| {
                        list.iter()
                            .find(|r| &r.task.id == id)
                            .map(|r| {
                                matches!(
                                    r.task.status,
                                    TaskStatus::Done | TaskStatus::Failed | TaskStatus::Canceled
                                )
                            })
                            .unwrap_or(true)
                    })
                };
                if finished {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(300)).await;
            }
            state.pending_web.lock().unwrap().remove(&batch);
            let _ = state.enqueue_upload_jobs(&account, &bucket, &batch, web);
        });
        Ok(total)
    }

    fn enqueue_upload_jobs(
        self: &Arc<Self>,
        account: &str,
        bucket: &str,
        batch: &str,
        jobs: Vec<(PathBuf, String)>,
    ) -> Result<Vec<String>, String> {
        let part_size = self.settings_snapshot().part_size_mb.clamp(1, 100) * 1024 * 1024;
        let mut ids = Vec::new();
        for (path, key) in jobs {
            let meta = std::fs::metadata(&path).map_err(|e| format!("{}: {e}", path.display()))?;
            let name = path
                .file_name()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_else(|| "unnamed".into());
            let id = uuid::Uuid::new_v4().to_string();
            let task = TransferTask {
                id: id.clone(),
                kind: TaskKind::Upload,
                account: account.to_string(),
                bucket: bucket.to_string(),
                key,
                name,
                local_path: path.to_string_lossy().to_string(),
                size: meta.len() as i64,
                transferred: 0,
                status: TaskStatus::Queued,
                error: String::new(),
                speed: 0,
                created_at: chrono::Utc::now().timestamp_millis(),
                part_size,
                upload_id: String::new(),
                parts: Vec::new(),
                batch: batch.to_string(),
            };
            self.tasks.lock().unwrap().push(TaskRecord {
                task,
                ctl: Arc::new(TaskCtl::default()),
            });
            ids.push(id.clone());
            self.spawn(id);
        }
        // 整批入队完只落盘、通知各一次（曾按文件逐个写整个列表，几千个文件时是 O(N²) 写盘）
        self.persist_dirty.store(false, Ordering::SeqCst);
        self.persist();
        let _ = self.app.emit("transfer://reset", ());
        self.sync_badge();
        Ok(ids)
    }

    pub fn enqueue_download(
        self: &Arc<Self>,
        account: &str,
        bucket: &str,
        items: Vec<(String, String, i64)>,
    ) -> Vec<String> {
        let batch = uuid::Uuid::new_v4().to_string();
        let mut ids = Vec::new();
        for (name, local, size) in items {
            let key_name = name.clone();
            let id = uuid::Uuid::new_v4().to_string();
            let task = TransferTask {
                id: id.clone(),
                kind: TaskKind::Download,
                account: account.to_string(),
                bucket: bucket.to_string(),
                key: name,
                name: key_name,
                local_path: local,
                size,
                transferred: 0,
                status: TaskStatus::Queued,
                error: String::new(),
                speed: 0,
                created_at: chrono::Utc::now().timestamp_millis(),
                part_size: 0,
                upload_id: String::new(),
                parts: Vec::new(),
                batch: batch.clone(),
            };
            self.tasks.lock().unwrap().push(TaskRecord {
                task,
                ctl: Arc::new(TaskCtl::default()),
            });
            ids.push(id.clone());
        }
        self.persist();
        for id in &ids {
            if let Some(task) = self.find(id) {
                self.publish(&task);
            }
            self.spawn(id.clone());
        }
        ids
    }

    fn find(&self, id: &str) -> Option<TransferTask> {
        self.tasks
            .lock()
            .unwrap()
            .iter()
            .find(|r| r.task.id == id)
            .map(|r| r.task.clone())
    }

    pub fn pause(&self, id: &str) {
        if let Some(rec) = self.tasks.lock().unwrap().iter().find(|r| r.task.id == id) {
            rec.ctl.pause.store(true, Ordering::SeqCst);
        }
        let _ = self.update(id, |t| {
            if matches!(t.status, TaskStatus::Running | TaskStatus::Queued) {
                t.status = TaskStatus::Paused;
            }
        });
    }

    pub fn resume(self: &Arc<Self>, id: &str) {
        let was_paused = {
            let list = self.tasks.lock().unwrap();
            match list.iter().find(|r| r.task.id == id) {
                Some(rec) => {
                    rec.ctl.pause.store(false, Ordering::SeqCst);
                    rec.task.status == TaskStatus::Paused
                }
                None => false,
            }
        };
        if was_paused {
            let _ = self.update(id, |t| t.status = TaskStatus::Queued);
            self.spawn(id.to_string());
        }
    }

    pub fn cancel(&self, id: &str) {
        if let Some(rec) = self.tasks.lock().unwrap().iter().find(|r| r.task.id == id) {
            rec.ctl.cancel.store(true, Ordering::SeqCst);
            rec.ctl.pause.store(false, Ordering::SeqCst);
        }
        let _ = self.update(id, |t| {
            if !matches!(t.status, TaskStatus::Done | TaskStatus::Failed) {
                t.status = TaskStatus::Canceled;
                t.speed = 0;
            }
        });
    }

    pub fn remove(&self, id: &str) {
        if let Some(rec) = self.tasks.lock().unwrap().iter().find(|r| r.task.id == id) {
            rec.ctl.cancel.store(true, Ordering::SeqCst);
        }
        self.tasks.lock().unwrap().retain(|r| r.task.id != id);
        self.persist();
        self.sync_badge();
    }

    pub fn clear_finished(&self) {
        self.tasks.lock().unwrap().retain(|r| {
            !matches!(
                r.task.status,
                TaskStatus::Done | TaskStatus::Failed | TaskStatus::Canceled
            )
        });
        self.persist();
        self.sync_badge();
    }

    pub fn resume_pending(self: &Arc<Self>) {
        let ids: Vec<String> = {
            let mut list = self.tasks.lock().unwrap();
            let mut ids = Vec::new();
            for rec in list.iter_mut() {
                if matches!(rec.task.status, TaskStatus::Queued | TaskStatus::Paused) {
                    rec.ctl.pause.store(false, Ordering::SeqCst);
                    rec.ctl.cancel.store(false, Ordering::SeqCst);
                    rec.task.status = TaskStatus::Queued;
                    rec.task.speed = 0;
                    ids.push(rec.task.id.clone());
                }
            }
            ids
        };
        if !ids.is_empty() {
            self.persist();
        }
        for id in ids {
            self.spawn(id);
        }
    }

    fn spawn(self: &Arc<Self>, id: String) {
        let state = self.clone();
        tauri::async_runtime::spawn(async move {
            run_task(state, id).await;
        });
    }

    /// 一批任务全部结束（完成/失败/取消）后只发一条通知
    fn notify_batch_finished(&self, batch: &str) {
        if batch.is_empty() {
            return;
        }
        if self.pending_web.lock().unwrap().contains(batch) {
            return;
        }
        {
            let mut seen = self.notified_batches.lock().unwrap();
            if seen.contains(batch) {
                return;
            }
            if seen.len() > 256 {
                seen.clear();
            }
            seen.insert(batch.to_string());
        }
        // 每完成一个任务都会走到这里：先只数状态，全结束才克隆整批任务，避免大批次 O(N²) 克隆
        let snapshot: Vec<TransferTask> = {
            let list = self.tasks.lock().unwrap();
            let pending = list.iter().any(|r| {
                r.task.batch == batch
                    && matches!(
                        r.task.status,
                        TaskStatus::Running | TaskStatus::Queued | TaskStatus::Paused
                    )
            });
            if pending {
                drop(list);
                self.notified_batches.lock().unwrap().remove(batch);
                return;
            }
            list.iter()
                .filter(|r| r.task.batch == batch)
                .map(|r| r.task.clone())
                .collect()
        };
        match batch_notification(&snapshot) {
            Some((title, body)) => self.notify(&title, &body),
            // 还有没跑完的，等最后一个结束再汇总
            None => {
                self.notified_batches.lock().unwrap().remove(batch);
            }
        }
    }

    fn notify(&self, title: &str, body: &str) {
        use tauri_plugin_notification::NotificationExt;
        if self.settings_snapshot().notifications {
            let _ = self.app.notification().builder().title(title).body(body).show();
        }
    }
}

fn ext_of(name: &str) -> String {
    Path::new(name)
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default()
}

pub fn guess_mime(name: &str) -> String {
    let ext = ext_of(name);
    let mime = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "ico" => "image/x-icon",
        "bmp" => "image/bmp",
        "avif" => "image/avif",
        "pdf" => "application/pdf",
        "txt" | "log" | "md" => "text/plain; charset=utf-8",
        "json" => "application/json",
        "xml" => "application/xml",
        "html" | "htm" => "text/html",
        "css" => "text/css",
        "js" | "mjs" => "application/javascript",
        "ts" => "application/typescript",
        "csv" => "text/csv",
        "yaml" | "yml" => "application/yaml",
        "zip" => "application/zip",
        "gz" | "tgz" => "application/gzip",
        "tar" => "application/x-tar",
        "rar" => "application/vnd.rar",
        "7z" => "application/x-7z-compressed",
        "mp4" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        "flac" => "audio/flac",
        "m4a" => "audio/mp4",
        "doc" => "application/msword",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xls" => "application/vnd.ms-excel",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "ppt" => "application/vnd.ms-powerpoint",
        "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        _ => "application/octet-stream",
    };
    mime.to_string()
}

fn part_len(number: usize, size: usize, part_size: usize) -> i64 {
    let start = (number - 1) * part_size;
    if start >= size {
        0
    } else {
        (size - start).min(part_size) as i64
    }
}

fn check_ctl(state: &AppState, id: &str, ctl: &TaskCtl) -> Result<(), TaskOutcome> {
    if ctl.cancel.load(Ordering::SeqCst) {
        return Err(TaskOutcome::Canceled);
    }
    if ctl.pause.load(Ordering::SeqCst) {
        let _ = state.update(id, |t| t.status = TaskStatus::Paused);
    }
    while ctl.pause.load(Ordering::SeqCst) {
        if ctl.cancel.load(Ordering::SeqCst) {
            return Err(TaskOutcome::Canceled);
        }
        std::thread::sleep(Duration::from_millis(120));
    }
    if ctl.cancel.load(Ordering::SeqCst) {
        return Err(TaskOutcome::Canceled);
    }
    Ok(())
}

async fn run_task(state: Arc<AppState>, id: String) {
    let (task, ctl) = {
        let list = state.tasks.lock().unwrap();
        match list.iter().find(|r| r.task.id == id) {
            Some(rec) => (rec.task.clone(), rec.ctl.clone()),
            None => return,
        }
    };
    if ctl.cancel.load(Ordering::SeqCst) {
        return;
    }
    let sem = match task.kind {
        TaskKind::Upload => state.upload_sem.lock().unwrap().clone(),
        TaskKind::Download => state.download_sem.lock().unwrap().clone(),
    };
    let permit = match sem.acquire_owned().await {
        Ok(p) => p,
        Err(_) => return,
    };
    if ctl.cancel.load(Ordering::SeqCst) {
        return;
    }
    state.set_status(&id, TaskStatus::Running, "");

    let retries = state.settings_snapshot().retries.max(1) as u32;
    let mut attempt: u32 = 0;
    let (outcome, client, current) = loop {
        attempt += 1;
        let current = {
            let list = state.tasks.lock().unwrap();
            match list.iter().find(|r| r.task.id == id) {
                Some(rec) => rec.task.clone(),
                None => return,
            }
        };
        let client = match state.oss_client(&current.account) {
            Ok(c) => c,
            Err(err) => break (Err(TaskOutcome::Failed(err)), None, current),
        };
        let outcome = match current.kind {
            TaskKind::Upload => upload_task(&state, &client, &current, &ctl).await,
            TaskKind::Download => download_task(&state, &client, &current, &ctl).await,
        };
        match outcome {
            Ok(()) => break (Ok(()), Some(client), current),
            Err(TaskOutcome::Canceled) => break (Err(TaskOutcome::Canceled), Some(client), current),
            Err(TaskOutcome::Failed(message)) => {
                if attempt < retries && !ctl.cancel.load(Ordering::SeqCst) {
                    let _ = state.update(&id, |t| {
                        t.error = format!("第 {attempt} 次失败，{:.0}s 后重试：{message}", 0.6 * attempt as f64);
                    });
                    tokio::time::sleep(Duration::from_millis(600 * attempt as u64)).await;
                    check_ctl_async(&ctl).await;
                    continue;
                }
                break (Err(TaskOutcome::Failed(message)), Some(client), current);
            }
        }
    };
    drop(permit);

    match outcome {
        Ok(()) => {
            state.set_status(&id, TaskStatus::Done, "");
            state.notify_batch_finished(&current.batch);
        }
        Err(TaskOutcome::Canceled) => {
            if let Some(client) = &client {
                if current.kind == TaskKind::Upload && !current.upload_id.is_empty() {
                    let _ = client
                        .abort_multipart(&current.bucket, &current.key, &current.upload_id)
                        .await;
                }
            }
            state.set_status(&id, TaskStatus::Canceled, "");
            state.notify_batch_finished(&current.batch);
        }
        Err(TaskOutcome::Failed(message)) => {
            state.set_status(&id, TaskStatus::Failed, &message);
            state.notify_batch_finished(&current.batch);
        }
    }
}

async fn check_ctl_async(ctl: &TaskCtl) {
    while ctl.pause.load(Ordering::SeqCst) {
        std::thread::sleep(Duration::from_millis(120));
    }
}

/// 上传进度节流器：body 是流式的，每吐一块都会回调，这里压到 250ms 一次并顺带算速度
struct UploadProgress {
    state: Arc<AppState>,
    id: String,
    base: i64,
    sent: i64,
    window: i64,
    last: std::time::Instant,
    speed: i64,
}

impl UploadProgress {
    fn new(state: &Arc<AppState>, id: &str, base: i64) -> Self {
        Self {
            state: state.clone(),
            id: id.to_string(),
            base,
            sent: 0,
            window: 0,
            last: std::time::Instant::now(),
            speed: 0,
        }
    }

    fn add(&mut self, delta: i64) {
        self.sent += delta;
        self.window += delta;
        let elapsed = self.last.elapsed();
        if elapsed.as_millis() < 250 {
            return;
        }
        let instant = (self.window as f64 / elapsed.as_secs_f64().max(0.001)) as i64;
        self.speed = if self.speed == 0 {
            instant
        } else {
            self.speed * 3 / 4 + instant / 4
        };
        self.last = std::time::Instant::now();
        self.window = 0;
        self.state
            .progress_with_speed(&self.id, self.base + self.sent, self.speed);
    }

    /// 请求失败重试：回到该分片起点，避免显示虚高的进度
    fn reset(&mut self, base: i64) {
        self.base = base;
        self.sent = 0;
        self.window = 0;
        self.last = std::time::Instant::now();
        self.state.progress_with_speed(&self.id, base, 0);
    }
}

async fn upload_task(
    state: &Arc<AppState>,
    client: &OssClient,
    base: &TransferTask,
    ctl: &TaskCtl,
) -> Result<(), TaskOutcome> {
    let path = PathBuf::from(&base.local_path);
    let size = std::fs::metadata(&path)
        .map(|m| m.len() as usize)
        .map_err(|e| TaskOutcome::Failed(format!("读取本地文件失败: {e}")))?;
    let key = base.key.clone();
    let content_type = guess_mime(&base.name);
    let retries = state.settings_snapshot().retries.max(1);

    if size <= base.part_size.max(1) {
        check_ctl(state, &base.id, ctl)?;
        let progress = Arc::new(std::sync::Mutex::new(UploadProgress::new(state, &base.id, 0)));
        let reporter = progress.clone();
        client
            .put_file(
                &base.bucket,
                &key,
                &path,
                size as u64,
                &content_type,
                move |delta| {
                    if let Ok(mut p) = reporter.lock() {
                        p.add(delta);
                    }
                },
            )
            .await
            .map_err(TaskOutcome::Failed)?;
        state.progress(&base.id, size as i64, size as i64);
        return Ok(());
    }

    let mut upload_id = base.upload_id.clone();
    if upload_id.is_empty() {
        upload_id = client
            .initiate_multipart(&base.bucket, &key, &content_type)
            .await
            .map_err(TaskOutcome::Failed)?;
        let id = upload_id.clone();
        let _ = state.update(&base.id, |t| t.upload_id = id);
    }

    let part_size = base.part_size.max(100 * 1024);
    let total_parts = (size + part_size - 1) / part_size;
    let mut parts = base.parts.clone();
    let mut transferred: i64 = parts.iter().map(|p| part_len(p.number, size, part_size)).sum();
    state.progress(&base.id, transferred, size as i64);

    for number in 1..=total_parts {
        if parts.iter().any(|p| p.number == number) {
            continue;
        }
        check_ctl(state, &base.id, ctl)?;
        let offset = (number - 1) * part_size;
        let len = (size - offset).min(part_size);
        let progress = Arc::new(std::sync::Mutex::new(UploadProgress::new(
            state,
            &base.id,
            transferred,
        )));
        let mut attempt = 0;
        let etag = loop {
            let reporter = progress.clone();
            match client
                .upload_part_file(
                    &base.bucket,
                    &key,
                    &upload_id,
                    number,
                    &path,
                    offset as u64,
                    len as u64,
                    move |delta| {
                        if let Ok(mut p) = reporter.lock() {
                            p.add(delta);
                        }
                    },
                )
                .await
            {
                Ok(etag) => break etag,
                Err(err) => {
                    attempt += 1;
                    if attempt >= retries {
                        return Err(TaskOutcome::Failed(err));
                    }
                    if let Ok(mut p) = progress.lock() {
                        p.reset(transferred);
                    }
                    tokio::time::sleep(Duration::from_millis(400 * attempt as u64)).await;
                    check_ctl(state, &base.id, ctl)?;
                }
            }
        };
        parts.push(PartCheckpoint { number, etag });
        let snapshot = parts.clone();
        transferred += len as i64;
        let done = transferred;
        let speed = progress.lock().map(|p| p.speed).unwrap_or(0);
        let _ = state.update(&base.id, |t| {
            t.parts = snapshot;
            t.transferred = done;
            t.speed = speed;
        });
    }

    parts.sort_by_key(|p| p.number);
    client
        .complete_multipart(&base.bucket, &key, &upload_id, &parts)
        .await
        .map_err(TaskOutcome::Failed)?;
    state.progress(&base.id, size as i64, size as i64);
    Ok(())
}

async fn download_task(
    state: &Arc<AppState>,
    client: &OssClient,
    base: &TransferTask,
    ctl: &TaskCtl,
) -> Result<(), TaskOutcome> {
    let dest = PathBuf::from(&base.local_path);
    if let Some(parent) = dest.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|e| TaskOutcome::Failed(format!("创建目录失败: {e}")))?;
    }
    let part_path = PathBuf::from(format!("{}.ossdl", base.local_path));
    let mut offset = tokio::fs::metadata(&part_path)
        .await
        .map(|m| m.len())
        .unwrap_or(0);

    let resp = client
        .get(&base.bucket, &base.key, Some((offset, None)))
        .await
        .map_err(TaskOutcome::Failed)?;

    // Server ignored the Range header: restart the file.
    if offset > 0 && resp.status() == reqwest::StatusCode::OK {
        offset = 0;
        let _ = tokio::fs::remove_file(&part_path).await;
    }

    let mut file = tokio::fs::OpenOptions::new()
        .create(true)
        .append(offset > 0)
        .write(true)
        .truncate(offset == 0)
        .open(&part_path)
        .await
        .map_err(|e| TaskOutcome::Failed(format!("写入本地文件失败: {e}")))?;

    let total = if base.size > 0 {
        base.size
    } else {
        resp.content_length().unwrap_or(0) as i64 + offset as i64
    };
    state.progress(&base.id, offset as i64, total);

    use futures_util::StreamExt;
    let mut stream = resp.bytes_stream();
    let mut last_emit = Instant::now();
    let mut last_bytes = offset as i64;
    let mut last_tick = Instant::now();
    let mut speed: i64 = 0;

    loop {
        if ctl.cancel.load(Ordering::SeqCst) {
            file.flush().await.ok();
            return Err(TaskOutcome::Canceled);
        }
        if ctl.pause.load(Ordering::SeqCst) {
            file.flush().await.ok();
            state.set_status(&base.id, TaskStatus::Paused, "");
            while ctl.pause.load(Ordering::SeqCst) {
                if ctl.cancel.load(Ordering::SeqCst) {
                    return Err(TaskOutcome::Canceled);
                }
                tokio::time::sleep(Duration::from_millis(150)).await;
            }
            state.set_status(&base.id, TaskStatus::Running, "");
        }
        match stream.next().await {
            Some(Ok(chunk)) => {
                file.write_all(&chunk)
                    .await
                    .map_err(|e| TaskOutcome::Failed(format!("写入本地文件失败: {e}")))?;
                offset += chunk.len() as u64;
                if last_emit.elapsed() >= Duration::from_millis(180) {
                    let now = Instant::now();
                    let delta = offset as i64 - last_bytes;
                    let secs = now.duration_since(last_tick).as_secs_f64().max(0.001);
                    let inst = (delta as f64 / secs) as i64;
                    speed = if speed == 0 { inst } else { (speed * 3 + inst) / 4 };
                    last_tick = now;
                    last_bytes = offset as i64;
                    last_emit = now;
                    let _ = state.update(&base.id, |t| {
                        t.transferred = offset as i64;
                        t.speed = speed;
                    });
                }
            }
            Some(Err(e)) => {
                file.flush().await.ok();
                return Err(TaskOutcome::Failed(format!("下载中断: {e}")));
            }
            None => break,
        }
    }

    file.flush().await.ok();
    state.progress(&base.id, offset as i64, offset as i64);
    drop(file);
    tokio::fs::rename(&part_path, &dest)
        .await
        .map_err(|e| TaskOutcome::Failed(format!("保存文件失败: {e}")))?;
    Ok(())
}
