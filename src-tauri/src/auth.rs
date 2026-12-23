const SERVICE: &str = "com.ossbrowser.desktop";

fn entry(id: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, id).map_err(|e| format!("钥匙串不可用: {e}"))
}

pub fn save_secret(id: &str, secret: &str) -> Result<(), String> {
    entry(id)?.set_password(secret).map_err(|e| format!("保存到钥匙串失败: {e}"))
}

pub fn get_secret(id: &str) -> Result<String, String> {
    entry(id)?
        .get_password()
        .map_err(|_| "钥匙串中找不到该 AK 的密钥，请重新登录后保存".to_string())
}

pub fn delete_secret(id: &str) -> Result<(), String> {
    match entry(id)?.delete_credential() {
        Ok(()) => Ok(()),
        Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("删除钥匙串条目失败: {e}")),
    }
}
