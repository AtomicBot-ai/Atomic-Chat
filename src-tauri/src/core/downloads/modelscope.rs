//! An alternate transport for one immutable, public HF file. The primary URL
//! remains the identity used by the progress tracker, partial and range map.
use super::helpers::{
    build_client_for_item, request_download_response, DownloadRequestError as Error, StageReporter,
};
use super::models::DownloadItem;
use reqwest::{header::HeaderMap, Client, Response};
use std::time::Duration;
use tokio::sync::OnceCell;
use url::Url;

const API: &str = "https://www.modelscope.cn/api/v1/models";

pub(crate) fn excluded(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    name.contains("uncensored") || name.contains("abliterated")
}

fn hex(value: &str, len: usize) -> bool {
    value.len() == len && value.bytes().all(|b| b.is_ascii_hexdigit())
}

struct Candidate {
    path: String,
    revision: String,
    size: u64,
    hash: String,
    item: DownloadItem,
    http1: bool,
}

impl Candidate {
    fn new(item: &DownloadItem, http1: bool) -> Option<Self> {
        let revision = item.modelscope.as_ref()?;
        let size = item.size?;
        let hash = item.sha256.as_ref()?;
        let url = Url::parse(&item.url).ok()?;
        if !matches!(url.host_str(), Some("huggingface.co" | "hf.co"))
            || url.scheme() != "https"
            || url.port().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
            || !url.username().is_empty()
            || url.password().is_some()
            || !hex(hash, 64)
            || size == 0
            || !(revision == "auto" || hex(revision, 40))
            || item.model_id.as_deref().is_some_and(excluded)
            || excluded(&item.save_path)
        {
            return None;
        }
        let mut parts = url.path().trim_start_matches('/').splitn(5, '/');
        let repo = format!("{}/{}", parts.next()?, parts.next()?);
        if !repo.split('/').all(|s| {
            !s.is_empty()
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        }) || parts.next()? != "resolve"
            || !hex(parts.next()?, 40)
        {
            return None;
        }
        // Decode the path once, preserving literal '+' and '&' in filenames.
        let encoded = format!(
            "p={}",
            parts.next()?.replace('+', "%2B").replace('&', "%26")
        );
        let path = url::form_urlencoded::parse(encoded.as_bytes())
            .next()?
            .1
            .into_owned();
        if excluded(&repo)
            || excluded(&path)
            || path.contains('\\')
            || path.chars().any(char::is_control)
            || path.split('/').any(|p| matches!(p, "." | ".." | ""))
        {
            return None;
        }
        let mut clean = item.clone();
        clean.hf_authorization = None;
        clean.url = format!("{API}/{repo}/repo");
        Some(Self {
            path,
            revision: revision.clone(),
            size,
            hash: hash.clone(),
            item: clean,
            http1,
        })
    }

    fn matching_revision<'a>(&self, data: &'a serde_json::Value) -> Option<&'a str> {
        if data["Code"] != 200 {
            return None;
        }
        data["Data"]["Files"].as_array()?.iter().find_map(|file| {
            let rev = file["Revision"].as_str()?;
            (file["Type"] == "blob"
                && file["Path"] == self.path
                && file["Size"] == self.size
                && file["Sha256"] == self.hash
                && hex(rev, 40))
            .then_some(rev)
        })
    }

    async fn resolve(&self) -> Result<(Client, String), String> {
        // Never reuse the client's default headers, even on a redirect.
        let client = build_client_for_item(&self.item, &HeaderMap::new(), self.http1)?;
        let mut url = Url::parse(&self.item.url).map_err(|e| e.to_string())?;
        let revision = if self.revision == "auto" {
            let listing = format!("{}/files?Revision=master&Recursive=true", self.item.url);
            let data = client
                .get(listing)
                .timeout(Duration::from_secs(15))
                .send()
                .await
                .and_then(Response::error_for_status)
                .map_err(|_| "ModelScope metadata unavailable")?
                .json::<serde_json::Value>()
                .await
                .map_err(|_| "Invalid ModelScope metadata")?;
            self.matching_revision(&data)
                .ok_or("No identical file on ModelScope")?
                .to_owned()
        } else {
            self.revision.clone()
        };
        url.query_pairs_mut()
            .append_pair("Revision", &revision)
            .append_pair("FilePath", &self.path);
        Ok((client, url.to_string()))
    }
}

/// All range workers for this file share one switch and one listing.
pub(super) struct Transport {
    primary: Client,
    candidate: Option<Candidate>,
    mirror: OnceCell<Result<(Client, String), String>>,
    stage: StageReporter,
}

impl Transport {
    pub(super) fn new(
        item: &DownloadItem,
        headers: &HeaderMap,
        http1: bool,
        stage: &StageReporter,
    ) -> Result<Self, String> {
        Ok(Self {
            primary: build_client_for_item(item, headers, http1)?,
            candidate: Candidate::new(item, http1),
            mirror: OnceCell::new(),
            stage: stage.clone(),
        })
    }

    pub(super) async fn get(
        &self,
        url: &str,
        start: u64,
        end: Option<u64>,
        size: u64,
        timeout: Duration,
        retries: u32,
    ) -> Result<Response, Error> {
        let primary = || request_download_response(&self.primary, url, start, end, size, timeout);
        let Some(candidate) = &self.candidate else {
            return primary().await;
        };
        // A missing mirror must not shorten the normal HF retry budget.
        if let Some(Err(message)) = self.mirror.get() {
            return primary().await.map_err(|error| match error {
                Error::Retryable(reason) => Error::Retryable(format!("{reason}. {message}")),
                Error::Unavailable(reason) => Error::Fatal(format!("{reason}. {message}")),
                other => other,
            });
        }
        // A reconnect after repeated body stalls should switch even if HF
        // keeps sending successful headers and no data.
        let (reason, retryable) = if self.mirror.initialized() || retries >= 2 {
            ("Hugging Face transfer interrupted".to_owned(), true)
        } else {
            match primary().await {
                Err(Error::Unavailable(message)) => (message, false),
                Err(Error::Retryable(message)) if retries > 0 => (message, true),
                result => return result,
            }
        };
        let resolved = self
            .mirror
            .get_or_init(|| async {
                let result = candidate.resolve().await;
                if result.is_ok() {
                    self.stage.report("modelscope", 0);
                }
                result
            })
            .await;
        let (client, mirror_url) = resolved.as_ref().map_err(|message| {
            let detail = format!("{reason}. {message}");
            if retryable {
                Error::Retryable(detail)
            } else {
                Error::Fatal(detail)
            }
        })?;
        request_download_response(client, mirror_url, start, end, size, timeout)
            .await
            .map_err(|err| match err {
                Error::Retryable(_) => Error::Retryable("ModelScope transfer interrupted".into()),
                Error::RestartRequired(reason) => Error::RestartRequired(reason),
                _ => Error::Fatal("Hugging Face and ModelScope downloads failed".into()),
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use hyper::service::{make_service_fn, service_fn};
    use hyper::{Body, Request, Response as Reply, Server};
    use serde_json::json;
    use std::{
        convert::Infallible,
        sync::{Arc, Mutex},
    };

    fn public_file() -> DownloadItem {
        DownloadItem {
            url: format!(
                "https://huggingface.co/owner/model/resolve/{}/dir/a%20b.gguf",
                "a".repeat(40)
            ),
            save_path: "model.gguf".into(),
            model_id: None,
            proxy: None,
            resume_key: None,
            hf_authorization: None,
            modelscope: Some("auto".into()),
            size: Some(6),
            sha256: Some("b".repeat(64)),
        }
    }

    fn listing() -> serde_json::Value {
        json!({"Code":200,"Data":{"Files":[{
            "Type":"blob","Path":"dir/a b.gguf","Size":6,
            "Sha256":"b".repeat(64),"Revision":"c".repeat(40)
        }]}})
    }

    #[test]
    fn only_a_public_pinned_identical_file_is_eligible() {
        let file = public_file();
        let candidate = Candidate::new(&file, false).unwrap();
        assert_eq!(
            candidate.matching_revision(&listing()).unwrap(),
            "c".repeat(40)
        );
        for (key, value) in [
            ("Size", json!(5)),
            ("Sha256", json!("d".repeat(64))),
            ("Revision", json!("master")),
            ("Path", json!("a b.gguf")),
        ] {
            let mut metadata = listing();
            metadata["Data"]["Files"][0][key] = value;
            assert!(candidate.matching_revision(&metadata).is_none());
        }
        for change in ["UnCenSored", "abliterated", "UNCENSORED-gguf"] {
            let mut item = file.clone();
            item.url = item.url.replace("owner/model", &format!("owner/{change}"));
            assert!(Candidate::new(&item, false).is_none());
        }
        for item in [
            DownloadItem {
                modelscope: None,
                ..file.clone()
            },
            DownloadItem {
                sha256: None,
                ..file.clone()
            },
            DownloadItem {
                url: file.url.replace("huggingface.co", "example.com"),
                ..file.clone()
            },
            DownloadItem {
                url: file.url.replace(&"a".repeat(40), "main"),
                ..file.clone()
            },
            DownloadItem {
                model_id: Some("model-Uncensored".into()),
                ..file
            },
        ] {
            assert!(Candidate::new(&item, false).is_none());
        }
    }

    #[tokio::test]
    async fn switch_preserves_ranges_is_shared_and_never_forwards_hf_headers() {
        let requests = Arc::new(Mutex::new(Vec::new()));
        let received = requests.clone();
        let server = Server::bind(&([127, 0, 0, 1], 0).into()).serve(make_service_fn(move |_| {
            let received = received.clone();
            async move {
                Ok::<_, Infallible>(service_fn(move |request: Request<Body>| {
                    let received = received.clone();
                    async move {
                        let path = request.uri().path();
                        received.lock().unwrap().push((
                            path.to_owned(),
                            request.headers().contains_key("authorization"),
                        ));
                        let response = match path {
                            "/401" => Reply::builder().status(401).body(Body::empty()),
                            "/busy" => Reply::builder().status(503).body(Body::empty()),
                            "/back" => Reply::builder().body(Body::from("abcdef")),
                            "/missing/files" => Reply::builder().status(404).body(Body::empty()),
                            "/gated" => Reply::builder().status(403).body(Body::from("GatedRepo")),
                            "/blocked" => Reply::builder()
                                .status(403)
                                .body(Body::from("Blocked in your country")),
                            "/mirror/files" => {
                                Reply::builder().body(Body::from(listing().to_string()))
                            }
                            "/mirror" => {
                                assert_eq!(request.headers()["range"], "bytes=3-5");
                                assert_eq!(
                                    request.uri().query().unwrap(),
                                    format!("Revision={}&FilePath=dir%2Fa+b.gguf", "c".repeat(40))
                                );
                                Reply::builder()
                                    .status(206)
                                    .header("content-range", "bytes 3-5/6")
                                    .body(Body::from("def"))
                            }
                            _ => panic!("unexpected request"),
                        };
                        Ok::<_, Infallible>(response.unwrap())
                    }
                }))
            }
        }));
        let base = format!("http://{}", server.local_addr());
        let task = tokio::spawn(server);
        let mut headers = HeaderMap::new();
        headers.insert("authorization", "Bearer fixture".parse().unwrap());
        let stage = StageReporter::from_fn(|stage| assert_eq!(stage.kind, "modelscope"));
        let mut transport = Transport::new(&public_file(), &headers, true, &stage).unwrap();
        transport.candidate.as_mut().unwrap().item.url = format!("{base}/mirror");
        let timeout = Duration::from_secs(3);
        for path in ["401", "gated"] {
            assert!(matches!(
                transport
                    .get(&format!("{base}/{path}"), 3, Some(5), 6, timeout, 0)
                    .await,
                Err(Error::Fatal(_))
            ));
            assert!(!transport.mirror.initialized());
        }
        for _ in 0..2 {
            let response = transport
                .get(&format!("{base}/blocked"), 3, Some(5), 6, timeout, 0)
                .await
                .unwrap();
            assert_eq!(response.bytes().await.unwrap(), "def");
        }
        let mut missing = Transport::new(&public_file(), &headers, true, &stage).unwrap();
        missing.candidate.as_mut().unwrap().item.url = format!("{base}/missing");
        assert!(matches!(
            missing
                .get(&format!("{base}/busy"), 0, None, 6, timeout, 1)
                .await,
            Err(Error::Retryable(_))
        ));
        let recovered = missing
            .get(&format!("{base}/back"), 0, None, 6, timeout, 2)
            .await
            .unwrap();
        assert_eq!(recovered.bytes().await.unwrap(), "abcdef");
        task.abort();
        assert_eq!(
            *requests.lock().unwrap(),
            vec![
                ("/401".into(), true),
                ("/gated".into(), true),
                ("/blocked".into(), true),
                ("/mirror/files".into(), false),
                ("/mirror".into(), false),
                ("/mirror".into(), false),
                ("/busy".into(), true),
                ("/missing/files".into(), false),
                ("/back".into(), true)
            ]
        );
    }
}
