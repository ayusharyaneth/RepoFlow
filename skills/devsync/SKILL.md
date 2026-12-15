---
name: devsync
description: Safely commit and push pending workspace changes to the active GitHub repository and branch (/devsync).
---

# Synchronize to GitHub (`/devsync`)

1. Call `repoflow_sync` for the active workspace.
2. Display the exact `🚀 Synced to GitHub` or `⚠️ GitHub Sync Failed` report returned by `repoflow_sync`.
3. Never fabricate commit hashes, file lists, or diff counts. If remote changes are ahead or sensitive files were blocked, report the exact reason and action required.
