use crate::types::*;
use base64::Engine;
use bytes::Bytes;
use http::{HeaderMap, HeaderName, HeaderValue, Method};
use percent_encoding::{utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};
use reqsign_aliyun_oss::{Credential, RequestSigner, SigningVersion};
use reqsign_core::{Context, SignRequest};
use futures_util::StreamExt;
use md5::Digest;
use std::path::Path;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio_util::io::ReaderStream;

/// RFC 3986 unreserved chars stay literal, everything else (including `/`) is encoded.
const ENC: &AsciiSet = &NON_ALPHANUMERIC
    .remove(b'-')
    .remove(b'_')
    .remove(b'.')
    .remove(b'~');

fn enc(value: &str) -> String {
    utf8_percent_encode(value, ENC).to_string()
}

fn enc_key(key: &str) -> String {
    key.split('/').map(enc).collect::<Vec<_>>().join("/")
}

fn xml_escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for ch in text.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(ch),
        }
    }
    out
}

fn truncate(text: &str, max: usize) -> String {
    text.chars().take(max).collect()
}

// ---------- minimal XML tree ----------

#[derive(Default, Debug, Clone)]
pub struct Node {
    pub name: String,
    pub text: String,
    pub children: Vec<Node>,
}

impl Node {
    fn child(&self, name: &str) -> Option<&Node> {
        self.children.iter().find(|n| n.name == name)
    }
    fn kids<'a>(&'a self, name: &'a str) -> impl Iterator<Item = &'a Node> + 'a {
        self.children.iter().filter(move |n| n.name == name)
    }
    fn text_of(&self, name: &str) -> String {
        self.child(name).map(|n| n.text.clone()).unwrap_or_default()
    }
}

pub fn parse_xml(xml: &str) -> Node {
    use quick_xml::events::Event;
    use quick_xml::Reader;

    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);
    let mut stack: Vec<Node> = vec![Node::default()];
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let name = String::from_utf8_lossy(e.name().as_ref()).to_string();
                stack.push(Node { name, ..Default::default() });
            }
            Ok(Event::End(_)) => {
                if stack.len() > 1 {
                    let done = stack.pop().unwrap();
                    stack.last_mut().unwrap().children.push(done);
                }
            }
            Ok(Event::Text(t)) => {
                if let Some(top) = stack.last_mut() {
                    top.text.push_str(&t.decode().unwrap_or_default());
                }
            }
            Ok(Event::CData(t)) => {
                if let Some(top) = stack.last_mut() {
                    top.text.push_str(&String::from_utf8_lossy(&t));
                }
            }
            Ok(Event::Eof) => break,
            Err(_) => break,
            _ => {}
        }
    }
    let wrapper = stack.pop().unwrap_or_default();
    if wrapper.children.len() == 1 {
        return wrapper.children.into_iter().next().unwrap();
    }
    wrapper
}

// ---------- client ----------

pub struct OssClient {
    http: reqwest::Client,
    ctx: Context,
    cred: Credential,
    pub region: String,
    pub endpoint: String,
}

impl OssClient {
    pub fn new(ak: &str, sk: &str, region: &str, endpoint: &str) -> Result<Self, String> {
        let region = region.trim().to_string();
        if region.is_empty() {
            return Err("缺少 region：OSS V4 签名必须指定 region".into());
        }
        let mut endpoint = endpoint.trim().trim_end_matches('/').to_string();
        for scheme in ["https://", "http://"] {
            if let Some(rest) = endpoint.strip_prefix(scheme) {
                endpoint = rest.to_string();
            }
        }
        if endpoint.is_empty() {
            endpoint = format!("oss-{region}.aliyuncs.com");
        }
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(16))
            .pool_idle_timeout(Duration::from_secs(90))
            .build()
            .map_err(|e| format!("创建 HTTP 客户端失败: {e}"))?;
        let ctx = Context::new().with_crypto(reqsign_crypto_rustcrypto::RustCryptoProvider::new());
        Ok(Self {
            http,
            ctx,
            cred: Credential {
                access_key_id: ak.to_string(),
                access_key_secret: sk.to_string(),
                security_token: None,
                expires_in: None,
            },
            region,
            endpoint,
        })
    }

    fn bucket_url(&self, bucket: &str) -> String {
        format!("https://{}.{}/", bucket, self.endpoint)
    }

    fn object_url(&self, bucket: &str, key: &str) -> String {
        format!("https://{}.{}/{}", bucket, self.endpoint, enc_key(key))
    }

    async fn sign(
        &self,
        bucket: &str,
        parts: &mut http::request::Parts,
        expires: Option<Duration>,
    ) -> Result<(), String> {
        RequestSigner::new(bucket)
            .with_region(self.region.clone())
            .with_signing_version(SigningVersion::V4)
            .sign_request(&self.ctx, parts, Some(&self.cred), expires)
            .await
            .map_err(|e| format!("请求签名失败: {e}"))
    }

    async fn send(
        &self,
        bucket: &str,
        method: Method,
        url: String,
        headers: HeaderMap,
        body: Option<Bytes>,
    ) -> Result<reqwest::Response, String> {
        let mut req = http::Request::builder()
            .method(method.clone())
            .uri(&url)
            .body(())
            .map_err(|e| format!("请求地址无效: {e}"))?;
        *req.headers_mut() = headers;
        let (mut parts, _) = req.into_parts();
        if let Some(host) = parts.uri.host() {
            let value = HeaderValue::from_str(host).map_err(|e| format!("Host 头无效: {e}"))?;
            parts.headers.insert(http::header::HOST, value);
        }
        self.sign(bucket, &mut parts, None).await?;

        let mut builder = self.http.request(method, &url).headers(parts.headers);
        if let Some(data) = body {
            builder = builder.body(data);
        }
        let resp = builder.send().await.map_err(|e| format!("网络错误: {e}"))?;
        if resp.status().is_success() {
            Ok(resp)
        } else {
            Err(self.read_error(resp).await)
        }
    }

    /// 流式 PUT：body 直接从文件读，边发边回调已发字节数（签名用 UNSIGNED-PAYLOAD，不预读 body）
    #[allow(clippy::too_many_arguments)]
    async fn send_stream(
        &self,
        bucket: &str,
        method: Method,
        url: String,
        mut headers: HeaderMap,
        path: &Path,
        offset: u64,
        len: u64,
        on_progress: impl Fn(i64) + Send + 'static,
    ) -> Result<reqwest::Response, String> {
        // OSS 的 PUT 不接受 chunked，必须给出 Content-Length（它参与签名，必须与实际字节数一致）
        headers.insert(http::header::CONTENT_LENGTH, HeaderValue::from(len));
        let mut req = http::Request::builder()
            .method(method.clone())
            .uri(&url)
            .body(())
            .map_err(|e| format!("请求地址无效: {e}"))?;
        *req.headers_mut() = headers;
        let (mut parts, _) = req.into_parts();
        if let Some(host) = parts.uri.host() {
            let value = HeaderValue::from_str(host).map_err(|e| format!("Host 头无效: {e}"))?;
            parts.headers.insert(http::header::HOST, value);
        }
        self.sign(bucket, &mut parts, None).await?;

        let mut file = tokio::fs::File::open(path)
            .await
            .map_err(|e| format!("打开文件失败: {e}"))?;
        if offset > 0 {
            file.seek(std::io::SeekFrom::Start(offset))
                .await
                .map_err(|e| format!("定位文件失败: {e}"))?;
        }
        let stream = ReaderStream::new(file.take(len)).map(move |chunk| match chunk {
            Ok(bytes) => {
                on_progress(bytes.len() as i64);
                Ok::<_, std::io::Error>(bytes)
            }
            Err(err) => Err(err),
        });

        let resp = self
            .http
            .request(method, &url)
            .headers(parts.headers)
            .body(reqwest::Body::wrap_stream(stream))
            .send()
            .await
            .map_err(|e| format!("网络错误: {e}"))?;
        if resp.status().is_success() {
            Ok(resp)
        } else {
            Err(self.read_error(resp).await)
        }
    }

    /// 整文件上传，边发边报进度
    pub async fn put_file(
        &self,
        bucket: &str,
        key: &str,
        path: &Path,
        len: u64,
        content_type: &str,
        on_progress: impl Fn(i64) + Send + 'static,
    ) -> Result<(), String> {
        let mut headers = HeaderMap::new();
        if !content_type.is_empty() {
            headers.insert(
                http::header::CONTENT_TYPE,
                HeaderValue::from_str(content_type).map_err(|e| e.to_string())?,
            );
        }
        self.send_stream(
            bucket,
            Method::PUT,
            self.object_url(bucket, key),
            headers,
            path,
            0,
            len,
            on_progress,
        )
        .await?;
        Ok(())
    }

    async fn read_error(&self, resp: reqwest::Response) -> String {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        let node = parse_xml(&text);
        let code = node.text_of("Code");
        if code.is_empty() {
            let detail = truncate(text.trim(), 300);
            if detail.is_empty() {
                format!(
                    "HTTP {} {}",
                    status.as_u16(),
                    status.canonical_reason().unwrap_or("")
                )
            } else {
                format!("HTTP {}: {}", status.as_u16(), detail)
            }
        } else {
            format!(
                "{} (HTTP {}): {}",
                code,
                status.as_u16(),
                node.text_of("Message")
            )
        }
    }

    // ---------- buckets ----------

    pub async fn list_buckets(&self) -> Result<Vec<BucketInfo>, String> {
        let url = format!("https://{}/", self.endpoint);
        let resp = self.send("", Method::GET, url, HeaderMap::new(), None).await?;
        let xml = resp.text().await.map_err(|e| e.to_string())?;
        let root = parse_xml(&xml);
        let list = root.child("Buckets").map(|n| n.children.clone()).unwrap_or_default();
        Ok(list
            .into_iter()
            .filter(|n| n.name == "Bucket")
            .map(|n| BucketInfo {
                name: n.text_of("Name"),
                region: n.text_of("Location"),
                created: n.text_of("CreationDate"),
            })
            .collect())
    }



    // ---------- objects ----------

    pub async fn list_objects(
        &self,
        bucket: &str,
        prefix: &str,
        token: &str,
        delimiter: bool,
    ) -> Result<ListResult, String> {
        let mut query = format!("list-type=2&max-keys=1000&prefix={}", enc(prefix));
        if delimiter {
            query.push_str("&delimiter=%2F");
        }
        if !token.is_empty() {
            query.push_str(&format!("&continuation-token={}", enc(token)));
        }
        let url = format!("https://{}.{}/?{}", bucket, self.endpoint, query);
        let resp = self.send(bucket, Method::GET, url, HeaderMap::new(), None).await?;
        let xml = resp.text().await.map_err(|e| e.to_string())?;
        let root = parse_xml(&xml);
        let mut entries = Vec::new();
        for node in root.kids("CommonPrefixes") {
            let value = node.text_of("Prefix");
            if value.is_empty() {
                continue;
            }
            entries.push(ObjectEntry {
                name: value.trim_end_matches('/').rsplit('/').next().unwrap_or("").to_string(),
                key: value,
                is_dir: true,
                size: 0,
                last_modified: String::new(),
                storage_class: String::new(),
                etag: String::new(),
            });
        }
        for node in root.kids("Contents") {
            let key = node.text_of("Key");
            // folder markers (`dir/`) duplicate CommonPrefixes; skip them entirely
            if key.ends_with('/') {
                continue;
            }
            entries.push(ObjectEntry {
                name: key.trim_end_matches('/').rsplit('/').next().unwrap_or("").to_string(),
                is_dir: key.ends_with('/'),
                key,
                size: node.text_of("Size").parse().unwrap_or(0),
                last_modified: node.text_of("LastModified"),
                storage_class: node.text_of("StorageClass"),
                etag: node.text_of("ETag").trim_matches('"').to_string(),
            });
        }
        let truncated = root.text_of("IsTruncated").eq_ignore_ascii_case("true");
        let next_token = root.text_of("NextContinuationToken");
        Ok(ListResult {
            entries,
            next_token,
            truncated,
        })
    }

    pub async fn head_object(&self, bucket: &str, key: &str) -> Result<ObjectMeta, String> {
        let resp = self
            .send(bucket, Method::HEAD, self.object_url(bucket, key), HeaderMap::new(), None)
            .await?;
        let hv = |name: &str| -> String {
            resp.headers()
                .get(name)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("")
                .to_string()
        };
        let user_meta = resp
            .headers()
            .iter()
            .filter_map(|(k, v)| {
                let name = k.as_str();
                if let Some(rest) = name.strip_prefix("x-oss-meta-") {
                    Some(MetaPair {
                        name: rest.to_string(),
                        value: v.to_str().unwrap_or("").to_string(),
                    })
                } else {
                    None
                }
            })
            .collect();
        Ok(ObjectMeta {
            key: key.to_string(),
            size: hv("content-length").parse().unwrap_or(0),
            content_type: hv("content-type"),
            etag: hv("etag").trim_matches('"').to_string(),
            last_modified: hv("last-modified"),
            storage_class: {
                let s = hv("x-oss-storage-class");
                if s.is_empty() { "Standard".into() } else { s }
            },
            content_disposition: hv("content-disposition"),
            cache_control: hv("cache-control"),
            user_meta,
        })
    }

    pub async fn object_exists(&self, bucket: &str, key: &str) -> Result<bool, String> {
        match self
            .send(bucket, Method::HEAD, self.object_url(bucket, key), HeaderMap::new(), None)
            .await
        {
            Ok(_) => Ok(true),
            Err(err) if err.contains("404") || err.contains("NoSuchKey") => Ok(false),
            Err(err) => Err(err),
        }
    }

    pub async fn get(
        &self,
        bucket: &str,
        key: &str,
        range: Option<(u64, Option<u64>)>,
    ) -> Result<reqwest::Response, String> {
        let mut headers = HeaderMap::new();
        if let Some((start, end)) = range {
            let value = match end {
                Some(e) => format!("bytes={start}-{e}"),
                None => format!("bytes={start}-"),
            };
            headers.insert(
                http::header::RANGE,
                HeaderValue::from_str(&value).map_err(|e| e.to_string())?,
            );
        }
        self.send(bucket, Method::GET, self.object_url(bucket, key), headers, None)
            .await
    }

    pub async fn put_bytes(
        &self,
        bucket: &str,
        key: &str,
        data: Bytes,
        content_type: &str,
    ) -> Result<String, String> {
        let mut headers = HeaderMap::new();
        if !content_type.is_empty() {
            headers.insert(
                http::header::CONTENT_TYPE,
                HeaderValue::from_str(content_type).map_err(|e| e.to_string())?,
            );
        }
        let resp = self
            .send(bucket, Method::PUT, self.object_url(bucket, key), headers, Some(data))
            .await?;
        Ok(resp
            .headers()
            .get("etag")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .trim_matches('"')
            .to_string())
    }

    pub async fn create_dir(&self, bucket: &str, prefix: &str) -> Result<(), String> {
        let key = if prefix.ends_with('/') {
            prefix.to_string()
        } else {
            format!("{prefix}/")
        };
        self.put_bytes(bucket, &key, Bytes::new(), "application/x-directory")
            .await
            .map(|_| ())
    }

    pub async fn delete_object(&self, bucket: &str, key: &str) -> Result<(), String> {
        self.send(bucket, Method::DELETE, self.object_url(bucket, key), HeaderMap::new(), None)
            .await
            .map(|_| ())
    }

    /// 批量删除（DeleteMultipleObjects，单次最多 1000 个 key）
    pub async fn delete_objects(&self, bucket: &str, keys: &[String]) -> Result<(), String> {
        if keys.is_empty() {
            return Ok(());
        }
        let mut body = String::from("<Delete><Quiet>true</Quiet>");
        for key in keys {
            body.push_str("<Object><Key>");
            body.push_str(&xml_escape(key));
            body.push_str("</Key></Object>");
        }
        body.push_str("</Delete>");
        let mut hasher = md5::Md5::new();
        hasher.update(body.as_bytes());
        let md5 = base64::engine::general_purpose::STANDARD.encode(hasher.finalize());
        let mut headers = HeaderMap::new();
        headers.insert(
            http::header::CONTENT_TYPE,
            HeaderValue::from_static("application/xml"),
        );
        headers.insert(
            HeaderName::from_static("content-md5"),
            HeaderValue::from_str(&md5).map_err(|e| e.to_string())?,
        );
        let url = format!("{}?delete", self.bucket_url(bucket));
        let resp = self
            .send(
                bucket,
                Method::POST,
                url,
                headers,
                Some(Bytes::from(body.into_bytes())),
            )
            .await?;
        // Quiet 模式下成功返回空 body，失败会带 <Error>
        let text = resp.text().await.unwrap_or_default();
        if text.contains("<Error>") {
            let node = parse_xml(&text);
            let code = node.text_of("Code");
            let message = node.text_of("Message");
            return Err(format!("批量删除失败: {code} {message}").trim().to_string());
        }
        Ok(())
    }

    pub async fn copy_object(
        &self,
        src_bucket: &str,
        src_key: &str,
        dst_bucket: &str,
        dst_key: &str,
        content_type: Option<&str>,
        meta: Option<&[MetaPair]>,
    ) -> Result<(), String> {
        let mut headers = HeaderMap::new();
        let source = format!("/{}/{}", src_bucket, enc_key(src_key));
        headers.insert(
            HeaderName::from_static("x-oss-copy-source"),
            HeaderValue::from_str(&source).map_err(|e| e.to_string())?,
        );
        if content_type.is_some() || meta.is_some() {
            headers.insert(
                HeaderName::from_static("x-oss-metadata-directive"),
                HeaderValue::from_static("REPLACE"),
            );
        }
        if let Some(ct) = content_type {
            headers.insert(
                http::header::CONTENT_TYPE,
                HeaderValue::from_str(ct).map_err(|e| e.to_string())?,
            );
        }
        for pair in meta.unwrap_or(&[]) {
            if pair.name.is_empty() {
                continue;
            }
            let name = HeaderName::from_bytes(format!("x-oss-meta-{}", pair.name).as_bytes())
                .map_err(|e| e.to_string())?;
            headers.insert(name, HeaderValue::from_str(&pair.value).map_err(|e| e.to_string())?);
        }
        self.send(dst_bucket, Method::PUT, self.object_url(dst_bucket, dst_key), headers, None)
            .await
            .map(|_| ())
    }

    pub async fn presign_url(
        &self,
        bucket: &str,
        host: &str,
        key: &str,
        expires: u64,
    ) -> Result<String, String> {
        let url = format!("https://{}/{}", host, enc_key(key));
        let req = http::Request::builder()
            .method(Method::GET)
            .uri(&url)
            .body(())
            .map_err(|e| e.to_string())?;
        let (mut parts, _) = req.into_parts();
        if let Some(value) = parts.uri.host().map(|h| h.to_string()) {
            parts
                .headers
                .insert(http::header::HOST, HeaderValue::from_str(&value).map_err(|e| e.to_string())?);
        }
        self.sign(bucket, &mut parts, Some(Duration::from_secs(expires.max(60).min(604_800))))
            .await?;
        Ok(parts.uri.to_string())
    }

    /// Bucket ACL grant, e.g. `private` / `public-read`.
    pub async fn bucket_acl(&self, bucket: &str) -> Result<String, String> {
        let url = format!("https://{}.{}/?acl", bucket, self.endpoint);
        let resp = self.send(bucket, Method::GET, url, HeaderMap::new(), None).await?;
        let xml = resp.text().await.map_err(|e| e.to_string())?;
        Ok(parse_xml(&xml).text_of("Grant"))
    }

    /// Custom domains bound to the bucket (CDN / CNAME).
    pub async fn bucket_cnames(&self, bucket: &str) -> Result<Vec<String>, String> {
        let url = format!("https://{}.{}/?cname", bucket, self.endpoint);
        let resp = self.send(bucket, Method::GET, url, HeaderMap::new(), None).await?;
        let xml = resp.text().await.map_err(|e| e.to_string())?;
        let root = parse_xml(&xml);
        Ok(root
            .kids("Cname")
            .map(|node| node.text_of("Domain"))
            .filter(|domain| !domain.is_empty())
            .collect())
    }

    pub async fn share_info(&self, bucket: &str, key: &str, expires: u64) -> Result<ShareInfo, String> {
        let acl = self.bucket_acl(bucket).await.unwrap_or_default().to_ascii_lowercase();
        let acl_public = matches!(acl.as_str(), "public-read" | "public-read-write");
        let mut hosts = self.bucket_cnames(bucket).await.unwrap_or_default();
        hosts.push(format!("{}.{}", bucket, self.endpoint));
        let mut urls = Vec::new();
        let mut any_public = false;
        for host in hosts {
            let plain = format!("https://{}/{}", host, enc_key(key));
            // 桶策略 / 自定义域名也可能让对象匿名可读，实测一次再决定是否签名
            let public = acl_public || self.is_public(&plain).await;
            any_public |= public;
            let url = if public {
                plain
            } else {
                self.presign_url(bucket, &host, key, expires).await?
            };
            urls.push(ShareUrl {
                label: host,
                url,
                signed: !public,
            });
        }
        Ok(ShareInfo {
            acl,
            public: any_public,
            urls,
        })
    }

    /// 匿名 HEAD 一次，判断该地址是否公开可读（不消耗签名、不带凭据）
    async fn is_public(&self, url: &str) -> bool {
        match self.http.head(url).send().await {
            Ok(resp) => resp.status().is_success() || resp.status().is_redirection(),
            Err(_) => false,
        }
    }

    // ---------- multipart ----------

    pub async fn initiate_multipart(
        &self,
        bucket: &str,
        key: &str,
        content_type: &str,
    ) -> Result<String, String> {
        let mut headers = HeaderMap::new();
        if !content_type.is_empty() {
            headers.insert(
                http::header::CONTENT_TYPE,
                HeaderValue::from_str(content_type).map_err(|e| e.to_string())?,
            );
        }
        let url = format!("{}?uploads=", self.object_url(bucket, key));
        let resp = self.send(bucket, Method::POST, url, headers, None).await?;
        let xml = resp.text().await.map_err(|e| e.to_string())?;
        let id = parse_xml(&xml).text_of("UploadId");
        if id.is_empty() {
            return Err("初始化分片上传失败：响应中没有 UploadId".into());
        }
        Ok(id)
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn upload_part_file(
        &self,
        bucket: &str,
        key: &str,
        upload_id: &str,
        number: usize,
        path: &Path,
        offset: u64,
        len: u64,
        on_progress: impl Fn(i64) + Send + 'static,
    ) -> Result<String, String> {
        let url = format!(
            "{}?partNumber={}&uploadId={}",
            self.object_url(bucket, key),
            number,
            enc(upload_id)
        );
        let resp = self
            .send_stream(
                bucket,
                Method::PUT,
                url,
                HeaderMap::new(),
                path,
                offset,
                len,
                on_progress,
            )
            .await?;
        Ok(resp
            .headers()
            .get("etag")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .trim_matches('"')
            .to_string())
    }

    pub async fn complete_multipart(
        &self,
        bucket: &str,
        key: &str,
        upload_id: &str,
        parts: &[PartCheckpoint],
    ) -> Result<(), String> {
        let mut body = String::from("<CompleteMultipartUpload>");
        for part in parts {
            body.push_str(&format!(
                "<Part><PartNumber>{}</PartNumber><ETag>\"{}\"</ETag></Part>",
                part.number, part.etag
            ));
        }
        body.push_str("</CompleteMultipartUpload>");
        let mut headers = HeaderMap::new();
        headers.insert(
            http::header::CONTENT_TYPE,
            HeaderValue::from_static("application/xml"),
        );
        let url = format!("{}?uploadId={}", self.object_url(bucket, key), enc(upload_id));
        self.send(bucket, Method::POST, url, headers, Some(Bytes::from(body)))
            .await
            .map(|_| ())
    }

    pub async fn abort_multipart(
        &self,
        bucket: &str,
        key: &str,
        upload_id: &str,
    ) -> Result<(), String> {
        let url = format!("{}?uploadId={}", self.object_url(bucket, key), enc(upload_id));
        self.send(bucket, Method::DELETE, url, HeaderMap::new(), None)
            .await
            .map(|_| ())
    }
}

