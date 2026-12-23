use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountMeta {
    pub id: String,
    #[serde(default)]
    pub label: String,
    pub region: String,
    pub endpoint: String,
    #[serde(default)]
    pub last_used: i64,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountInput {
    pub id: String,
    #[serde(default)]
    pub secret: String,
    pub region: String,
    pub endpoint: String,
    #[serde(default)]
    pub label: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BucketInfo {
    pub name: String,
    pub region: String,
    pub created: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ObjectEntry {
    pub key: String,
    pub name: String,
    pub is_dir: bool,
    pub size: i64,
    pub last_modified: String,
    pub storage_class: String,
    pub etag: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListResult {
    pub entries: Vec<ObjectEntry>,
    pub next_token: String,
    pub truncated: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MetaPair {
    pub name: String,
    pub value: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ObjectMeta {
    pub key: String,
    pub size: i64,
    pub content_type: String,
    pub etag: String,
    pub last_modified: String,
    pub storage_class: String,
    pub content_disposition: String,
    pub cache_control: String,
    pub user_meta: Vec<MetaPair>,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum TaskKind {
    Upload,
    Download,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum TaskStatus {
    Queued,
    Running,
    Paused,
    Done,
    Failed,
    Canceled,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferTask {
    pub id: String,
    pub kind: TaskKind,
    pub account: String,
    pub bucket: String,
    pub key: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub local_path: String,
    pub size: i64,
    #[serde(default)]
    pub transferred: i64,
    pub status: TaskStatus,
    #[serde(default)]
    pub error: String,
    #[serde(default)]
    pub speed: i64,
    pub created_at: i64,
    #[serde(default)]
    pub part_size: usize,
    #[serde(default)]
    pub upload_id: String,
    #[serde(default)]
    pub parts: Vec<PartCheckpoint>,
    /// 同一批入队的任务共享一个批次号，用于把完成通知合并成一条
    #[serde(default)]
    pub batch: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PartCheckpoint {
    pub number: usize,
    pub etag: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub upload_concurrency: usize,
    pub download_concurrency: usize,
    pub part_size_mb: usize,
    pub retries: usize,
    pub thumbnails: bool,
    pub notifications: bool,
    pub last_account: String,
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default = "default_true")]
    pub auto_check_updates: bool,
    #[serde(default)]
    pub auto_install_updates: bool,
}

fn default_theme() -> String {
    "auto".into()
}

fn default_true() -> bool {
    true
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            upload_concurrency: 3,
            download_concurrency: 3,
            part_size_mb: 8,
            retries: 3,
            thumbnails: true,
            notifications: true,
            last_account: String::new(),
            theme: default_theme(),
            auto_check_updates: true,
            auto_install_updates: false,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bookmark {
    pub id: String,
    pub label: String,
    pub bucket: String,
    pub prefix: String,
    /// 所属收藏分组 id，空字符串表示未分组
    #[serde(default)]
    pub group: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FavoriteGroup {
    pub id: String,
    #[serde(default)]
    pub label: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub version: String,
    pub data_dir: String,
    pub native: bool,
}

#[derive(Serialize, Default, Clone)]
pub struct ShareUrl {
    pub label: String,
    pub url: String,
    pub signed: bool,
}

#[derive(Serialize, Default, Clone)]
pub struct ShareInfo {
    pub acl: String,
    pub public: bool,
    pub urls: Vec<ShareUrl>,
}
