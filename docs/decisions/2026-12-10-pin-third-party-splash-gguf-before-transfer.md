# Pin third-party Splash GGUF before transfer

- Date: 2026-12-10
- Status: Accepted

When a Hub card suggests a third-party GGUF, the user selects its quant and a draft from a curated profile of the same family. The card resolves the exact repository revision and requires a Git LFS SHA-256 for each complete shard. Tauri checks that Hugging Face confirms the commit and object before it reads the fixed 24-byte GGUF prefix. The response has to be an exact partial range with the expected total length. Only the initial request receives the user's token.

The immutable revision, file sizes, published hashes and their provenance are saved with the plan. Resume retains the same pins, and the downloader verifies each complete file before Splash prepares it. The bounded probe establishes file format and source identity. The bundled engine establishes local compatibility. Files without a published LFS digest remain outside this acquisition path.
