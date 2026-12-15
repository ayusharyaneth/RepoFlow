---
name: repoflow-onboarding
description: >-
  First-time onboarding and configuration workflow for the RepoFlow plugin.
  Use when onboardingCompleted is false or when the user runs /devsetup.
---

# RepoFlow Onboarding & Setup

1. Call `repoflow_get_state` for the active workspace to inspect `globalConfig.onboardingCompleted` and `projectConfig`.
2. Call `repoflow_open_dashboard` so the user gets the interactive RepoFlow Control Center UI.
3. Clearly explain the three independent capabilities:
   - **A. Local Development Server**: Detects framework, dev command, and port; starts and monitors the server; stops or restarts on request.
   - **B. Same-Wi-Fi Mobile Testing**: Opt-in LAN binding (`0.0.0.0`), detects reachable private IPv4 address, displays mobile URL for phone testing on the same Wi-Fi.
   - **C. Automatic GitHub Synchronization**: Monitors saved file changes, verifies Git repo/branch and safety rules (never commits `.env`, keys, or secrets), commits & pushes, and outputs structured sync reports.
4. Let the user enable/disable any capability independently and choose their preferred sync mode (`automatic`, `approval`, or `manual`).
5. Persist their choices via `repoflow_save_onboarding` (with `onboardingCompleted: true`) and/or `repoflow_configure_project`.
