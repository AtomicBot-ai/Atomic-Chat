---
date: 2026-12-17
title: "Check the merged tree and release candidate before shipping"
---

# Check the merged tree and release candidate before shipping

- **Context**
  An older branch can restore retired request adapters or stale release metadata
  during conflict resolution. A changed-lines check misses files restored wholesale.
- **Decision**
  Run `scripts/check_candidate.py` against Git objects. On pull requests use the base
  revision's checker on the merge result. Keep the job read-only. Check distinctive
  implementation fragments and review references in documentation. Model repository
  IDs and local import paths remain valid.
  Desktop and web must pin the same Core release in both manifests and the lockfile.
  Check the app version and three README installers against the base. The release
  workflow checks the build commit against main before opening a draft.
  Production promotion requires a successful release check for that commit.
  A manual draft without a tag must pin its commit. Already published retries
  can still repair the manifest and README.
- **Consequences**
  Review findings before merging. Preserve attribution and license notices when
  resolving a finding. The patterns detect known regressions and cannot establish
  provenance. A new approved layout or release scheme may need a policy change
  in advance. Run `python3 -I scripts/test_check_candidate.py` to test the rules.
  To check staged changes, pass `"$(git write-tree)"` instead of HEAD.
- **Owner**
  Team.
- **Links**
  [Original report](https://github.com/AtomicBot-ai/Atomic-Chat/issues/523),
  [candidate checker](../../scripts/check_candidate.py).
