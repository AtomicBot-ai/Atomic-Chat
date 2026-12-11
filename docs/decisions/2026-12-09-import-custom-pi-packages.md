---
date: 2026-12-09
title: Snapshot local Pi package imports
---

# Snapshot local Pi package imports

Folder imports copy the user's package and its prepared dependencies into a staged directory and publish through the existing version registry. Local packages can use Pi's conventional resource folders without npm publication. Each record stores the canonical source folder so that a reimport from the same source can preserve chat selection. A different source with the same package name must be removed or renamed before installation.

JSON imports resolve npm names to exact versions before installing and leave successful entries installed if a later entry fails. Imported packages follow the [installation defaults](2026-12-10-enable-installed-pi-packages.md).
