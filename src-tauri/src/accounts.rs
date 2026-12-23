use crate::auth;
use crate::oss::OssClient;
use crate::store::{data_path, read_json, write_json};
use crate::types::{AccountInput, AccountMeta};
use std::path::PathBuf;

pub struct Accounts {
    dir: PathBuf,
}

impl Accounts {
    pub fn new(dir: PathBuf) -> Self {
        Self { dir }
    }

    fn path(&self) -> PathBuf {
        data_path(&self.dir, "accounts.json")
    }

    pub fn list(&self) -> Vec<AccountMeta> {
        let mut list: Vec<AccountMeta> = read_json(&self.path());
        list.sort_by_key(|a| -a.last_used);
        list
    }

    pub fn get(&self, id: &str) -> Result<AccountMeta, String> {
        self.list()
            .into_iter()
            .find(|a| a.id == id)
            .ok_or_else(|| format!("找不到账号 {id}，请重新登录"))
    }

    pub fn client(&self, id: &str) -> Result<OssClient, String> {
        let meta = self.get(id)?;
        let secret = auth::get_secret(id)?;
        OssClient::new(id, &secret, &meta.region, &meta.endpoint)
    }

    /// Saves an account. Empty `secret` keeps the stored one (used when editing).
    pub fn save(&self, input: &AccountInput) -> Result<AccountMeta, String> {
        let id = input.id.trim().to_string();
        if id.is_empty() {
            return Err("AccessKey ID 不能为空".into());
        }
        if !input.secret.trim().is_empty() {
            auth::save_secret(&id, input.secret.trim())?;
        } else {
            // make sure we can still read it
            auth::get_secret(&id)?;
        }
        let mut list = self.list();
        let meta = AccountMeta {
            id: id.clone(),
            label: if input.label.trim().is_empty() {
                id.clone()
            } else {
                input.label.trim().to_string()
            },
            region: input.region.trim().to_string(),
            endpoint: input.endpoint.trim().to_string(),
            last_used: chrono::Utc::now().timestamp_millis(),
        };
        list.retain(|a| a.id != id);
        list.insert(0, meta.clone());
        write_json(&self.path(), &list);
        Ok(meta)
    }

    pub fn delete(&self, id: &str) -> Result<(), String> {
        auth::delete_secret(id)?;
        let mut list = self.list();
        list.retain(|a| a.id != id);
        write_json(&self.path(), &list);
        Ok(())
    }
}
