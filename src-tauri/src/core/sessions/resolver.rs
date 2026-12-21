//! The one place the app asks "where is this model being served?".
//!
//! Before the core, the answer came from locking a plugin's session map, and every caller did it
//! themselves — the proxy in nine places, the agent in three, the RAG bridge in one. Stage 3b put
//! one resolver in front of all of them; stage 6 (PLAN.md §4) removed the plugin maps from it. The
//! core owns every local runtime now, so the answer is the app's mirror of the core's session
//! table, and nothing else.
//!
//! The mirror is emptied whenever the attachment goes, so a model never resolves to a port that
//! died with its core. On mobile no core runs; the mirror stays empty and only cloud providers
//! route.
//!
//! Nothing here caches. A resolution is only true for as long as the process behind it lives.

use std::sync::Arc;

use super::mirror::{CoreSession, CoreSessions};
use crate::core::server::proxy::model_ids_match;

pub const PROVIDER_LLAMACPP: &str = "llamacpp";
pub const PROVIDER_LLAMACPP_UPSTREAM: &str = "llamacpp-upstream";
/// The PrismML llama.cpp fork: the only engine that runs Bonsai's `PQ2_0` / `PTQ1_0` files.
pub const PROVIDER_ATOMIC_PRISM: &str = "atomic-prism";
pub const PROVIDER_MLX: &str = "mlx";
/// Never searched by default — the proxy does not route to it — but the webview asks the resolver
/// for its sessions by this name.
pub const PROVIDER_FOUNDATION_MODELS: &str = "foundation-models";
/// The managed engines (change `add-vllm-runtime`, design D14; SGLang, change `add-sglang-runtime`):
/// the core runs each in a container and serves every session on a loopback gateway that checks the
/// session's key. Linux, and Windows in Atomic Chat's WSL distribution. Not in the default search
/// order either: on desktop the core's own `:1337` routes them; the app asks for them by name (chat,
/// agent). Rust cannot read the webview's registry (`lib/managed-engines.ts`), so a new engine is
/// added here by hand, in the same order.
pub const MANAGED_PROVIDERS: [&str; 3] = ["vllm", "sglang", "tensorrt-llm"];

/// Microsoft Foundry Local (change `add-foundry-local`): the core runs each model in a host process
/// behind a loopback gateway that checks the session's key. Not in the default search order: the
/// core's own `:1337` routes it; the app asks for it by name (chat, agent).
pub const PROVIDER_FOUNDRY_LOCAL: &str = "foundry-local";

/// Google LiteRT-LM (change `add-litert-lm-runtime`): the same shape as Foundry Local — a host
/// process per model with its own OpenAI server behind the core's gateway. Asked for by name only.
pub const PROVIDER_LITERT_LM: &str = "litert-lm";

/// Qualcomm GenieX (change `add-geniex-runtime`): the same shape again — a host process per model
/// on a Snapdragon X laptop with its own OpenAI server behind the core's gateway. Asked for by name
/// only.
pub const PROVIDER_GENIEX: &str = "geniex";

/// Whether `provider` is a managed engine: its sessions are containers behind the core's gateway.
pub fn is_managed_provider(provider: &str) -> bool {
    MANAGED_PROVIDERS.contains(&provider)
}

/// Search order for a request that does not name a provider.
///
/// The order the proxy has always used. It matters when the same model id is loaded under two
/// backends: the first one found wins, and changing that would silently redirect traffic.
/// `atomic-prism` came later and is last, so it never takes a model from an older provider.
pub const PROVIDER_SEARCH_ORDER: [&str; 4] = [
    PROVIDER_LLAMACPP,
    PROVIDER_LLAMACPP_UPSTREAM,
    PROVIDER_MLX,
    PROVIDER_ATOMIC_PRISM,
];

/// A resolved session: everything a caller needs to send a request to a running model.
pub type ResolvedSession = CoreSession;

pub struct SessionResolver {
    core: Arc<CoreSessions>,
}

impl SessionResolver {
    pub fn new(core: Arc<CoreSessions>) -> Self {
        Self { core }
    }

    #[cfg(desktop)]
    pub(super) fn local_sessions(&self) -> Vec<CoreSession> {
        self.core.list()
    }

    /// Where a model is served, searching every provider in the established order.
    pub async fn find(&self, model_id: &str) -> Option<ResolvedSession> {
        for provider in PROVIDER_SEARCH_ORDER {
            if let Some(session) = self.find_in(provider, model_id).await {
                return Some(session);
            }
        }
        None
    }

    /// Where a model is served by one specific provider.
    pub async fn find_in(&self, provider: &str, model_id: &str) -> Option<ResolvedSession> {
        self.core.find_by_provider(provider, model_id)
    }

    /// Everything currently loaded, across every provider — what `GET /models` answers with.
    pub async fn served(&self) -> Vec<ResolvedSession> {
        let mut all = Vec::new();
        for provider in PROVIDER_SEARCH_ORDER {
            all.extend(self.list_in(provider).await);
        }
        all
    }

    pub async fn list_in(&self, provider: &str) -> Vec<ResolvedSession> {
        self.core
            .list()
            .into_iter()
            .filter(|s| s.provider == provider)
            .collect()
    }

    /// Whether anything at all is loaded — the proxy tells "no models running" (503) from "that
    /// model is not loaded" (404) with this.
    pub async fn any_loaded(&self) -> bool {
        for provider in PROVIDER_SEARCH_ORDER {
            if !self.list_in(provider).await.is_empty() {
                return true;
            }
        }
        false
    }

    /// A session that can produce embeddings, preferring `preferred` when it is loaded.
    ///
    /// The preferred model wins wherever it is running — only if it is running nowhere does the
    /// first embedding session in provider order do instead. Checking one provider's fallback
    /// before another provider's preferred model would quietly send embeddings to the wrong model
    /// whenever both were loaded.
    ///
    /// Upstream is first because it is the provider the bundled embedding model ships for.
    pub async fn find_embedding(&self, preferred: &str) -> Option<ResolvedSession> {
        const ORDER: [&str; 3] = [PROVIDER_LLAMACPP_UPSTREAM, PROVIDER_LLAMACPP, PROVIDER_MLX];
        let mut loaded = Vec::new();
        for provider in ORDER {
            loaded.extend(
                self.list_in(provider)
                    .await
                    .into_iter()
                    .filter(|s| s.is_embedding),
            );
        }
        loaded
            .iter()
            .find(|s| model_ids_match(&s.model_id, preferred))
            .cloned()
            .or_else(|| loaded.into_iter().next())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn core_with(sessions: Vec<serde_json::Value>) -> Arc<CoreSessions> {
        let mirror = Arc::new(CoreSessions::new());
        mirror.apply_snapshot(1, "i", &json!({ "sessions": sessions }));
        mirror
    }

    fn session(model_id: &str, port: i32, provider: &str, is_embedding: bool) -> serde_json::Value {
        json!({
            "pid": 900,
            "port": port,
            "model_id": model_id,
            "model_path": format!("/models/{model_id}.gguf"),
            "is_embedding": is_embedding,
            "api_key": format!("core-key-{port}"),
            "provider": provider,
        })
    }

    #[tokio::test]
    async fn it_answers_from_the_core_mirror_for_the_named_provider_only() {
        let r = SessionResolver::new(core_with(vec![
            session("demo", 3001, PROVIDER_LLAMACPP_UPSTREAM, false),
            session("qwen", 3002, PROVIDER_MLX, false),
            session("apple/on-device", 3003, PROVIDER_FOUNDATION_MODELS, false),
        ]));

        assert_eq!(r.find_in(PROVIDER_LLAMACPP_UPSTREAM, "demo").await.unwrap().port, 3001);
        assert!(r.find_in(PROVIDER_LLAMACPP, "demo").await.is_none());
        assert_eq!(r.find_in(PROVIDER_FOUNDATION_MODELS, "apple/on-device").await.unwrap().api_key, "core-key-3003");
        assert_eq!(r.find("qwen").await.unwrap().provider, PROVIDER_MLX);
        // Foundation Models is never searched without naming it: the proxy does not route to it.
        assert!(r.find("apple/on-device").await.is_none());
    }

    #[tokio::test]
    async fn atomic_prism_sessions_are_searched_served_and_counted() {
        let r = SessionResolver::new(core_with(vec![
            session("bonsai", 3001, PROVIDER_ATOMIC_PRISM, false),
            session("demo", 3002, PROVIDER_LLAMACPP_UPSTREAM, false),
        ]));
        assert_eq!(r.find("bonsai").await.unwrap().provider, PROVIDER_ATOMIC_PRISM);
        assert_eq!(r.served().await.len(), 2);
        assert_eq!(PROVIDER_SEARCH_ORDER.last(), Some(&PROVIDER_ATOMIC_PRISM));
        let prism = session("bonsai", 3001, PROVIDER_ATOMIC_PRISM, false);
        assert!(SessionResolver::new(core_with(vec![prism])).any_loaded().await);
    }

    #[tokio::test]
    async fn a_managed_session_is_found_by_naming_its_engine_and_never_by_the_default_search() {
        // change add-sglang-runtime: `sglang` is the third managed engine, asked for by name like the
        // other two; the proxy's default search never routes to one.
        for provider in ["vllm", "sglang", "tensorrt-llm"] {
            assert!(is_managed_provider(provider), "{provider}");
            let r = SessionResolver::new(core_with(vec![session("Qwen/Qwen3.5-2B", 4001, provider, false)]));
            assert_eq!(r.find_in(provider, "Qwen/Qwen3.5-2B").await.unwrap().provider, provider);
            assert!(r.find("Qwen/Qwen3.5-2B").await.is_none(), "{provider}");
        }
        assert_eq!(MANAGED_PROVIDERS, ["vllm", "sglang", "tensorrt-llm"]);
    }

    #[tokio::test]
    async fn dots_and_underscores_resolve_the_same_model() {
        let r = SessionResolver::new(core_with(vec![session("qwen3.5", 3001, PROVIDER_LLAMACPP, false)]));
        assert_eq!(r.find("qwen3_5").await.unwrap().port, 3001);
    }

    #[tokio::test]
    async fn served_lists_every_searched_provider_and_says_whether_anything_runs() {
        let r = SessionResolver::new(core_with(vec![
            session("a", 3001, PROVIDER_LLAMACPP, false),
            session("b", 3002, PROVIDER_MLX, false),
            session("apple/on-device", 3003, PROVIDER_FOUNDATION_MODELS, false),
        ]));
        assert_eq!(r.served().await.len(), 2);
        assert!(r.any_loaded().await);
        assert!(!SessionResolver::new(core_with(vec![])).any_loaded().await);
    }

    #[tokio::test]
    async fn an_emptied_mirror_reports_nothing_rather_than_a_port_that_died_with_the_core() {
        let core = core_with(vec![session("demo", 3001, PROVIDER_LLAMACPP_UPSTREAM, false)]);
        let r = SessionResolver::new(Arc::clone(&core));
        core.invalidate(1);
        assert!(r.find("demo").await.is_none());
        assert!(!r.any_loaded().await);
    }

    #[tokio::test]
    async fn the_preferred_embedding_model_wins_across_providers_and_a_text_model_never_does() {
        let r = SessionResolver::new(core_with(vec![
            session("bge", 3002, PROVIDER_LLAMACPP_UPSTREAM, true),
            session("sentence-transformer-mini", 3100, PROVIDER_LLAMACPP, true),
            session("text", 3001, PROVIDER_LLAMACPP_UPSTREAM, false),
        ]));
        assert_eq!(r.find_embedding("sentence-transformer-mini").await.unwrap().port, 3100);
        let fallback = SessionResolver::new(core_with(vec![
            session("text", 3001, PROVIDER_LLAMACPP_UPSTREAM, false),
            session("bge", 3002, PROVIDER_LLAMACPP_UPSTREAM, true),
        ]));
        assert_eq!(fallback.find_embedding("sentence-transformer-mini").await.unwrap().port, 3002);
        let text_only = SessionResolver::new(core_with(vec![session("text", 3001, PROVIDER_LLAMACPP, false)]));
        assert!(text_only.find_embedding("sentence-transformer-mini").await.is_none());
    }
}
