---
date: 2026-12-14
title: "Announce new production releases in Discord"
---

# 2026-12-14 — Announce new production releases in Discord

- **Context** — The release operator rewrites GitHub notes for the Atomic Chat announcements channel. The same production command also retries Store submissions for an existing release.
- **Decision** — Preview a single English post from the GitHub notes and send it on first publication after updating the download links. Resolve the bot credential in the release script only, suppress mentions, and keep the destination fixed. A Discord-only retry checks recent posts for the exact tag URL and uses the same Discord nonce.
- **Editorial workflow** — Use the AI/ML API model from the release notes workflow to rank and rewrite all change bullets, including Agent Mode features late in the list. Validate the structured copy locally and render the links and version from the selected tag. Reuse the preview for delivery so the model only runs once per invocation. Dry runs use the same API. A missing key, invalid response or provider outage falls back to the local template.
- **Consequences** — Store retries cannot trigger a new post. A failed announcement needs an explicit retry for the latest version. Duplicate detection covers the last 100 channel messages and Discord's short nonce window. Long notes keep whole bullets and a link to the full release.
- **Owner** — team.
- **Links** — [Release instructions](../../DEVELOP.md#announce-a-production-release-in-discord), [release script](../../scripts/release-prod.mjs), [Discord messages](https://docs.discord.com/developers/resources/message#create-message).
