---
name: devstart
description: >-
  Start the local development server (/devstart) or LAN-accessible server for
  same-Wi-Fi mobile testing (/devstart --lan).
---

# Start Development Server (`/devstart` / `/devstart --lan`)

1. Determine whether LAN mode was requested (`--lan` flag or mobile testing request).
2. Call `repoflow_start_server` with `workspacePath` and `lan: true|false`.
3. If `needsCustomCommand` is returned, ask the user for the project's development command, save it using `repoflow_configure_project`, and retry `repoflow_start_server`.
4. Display the exact server report returned by the tool (Desktop URL, Port, Framework, and for `--lan` the Mobile LAN URL plus the same-Wi-Fi security notice). Never invent URLs.
