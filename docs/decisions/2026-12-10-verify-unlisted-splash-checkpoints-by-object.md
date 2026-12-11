# Verify unlisted Splash checkpoints by object identity

- Date: 2026-12-10
- Status: Accepted

A third-party safetensors checkpoint is assembled from the selected directory's verified configuration and shard index. A single weight needs no index. Split checkpoints use exactly the shards named by their index. The tokenizer pair must be complete at the root or in tokenizer-compat. The configuration selects the supported packing and can offer a separate vision variant.

The desktop verifies the commit and the object's identity at the pinned Hugging Face URL before following an HTTPS storage redirect. A safetensors weight's header reads have an 8 MiB limit before transfer. A server that ignores a range is rejected before the response body is read. The first request alone receives the user's token.

An LFS SHA-256 comes from the repository listing or its pinned strong ETag. Regular Git objects are verified against their Git blob ID and get a locally computed SHA-256. Preflight reads at most 32 MiB per metadata file or unpinned Git object. The installation journal records the identity and digest provenance, and the downloader verifies the complete contents before preparation. The user can choose local copies when remote provenance is unavailable.
