# RepoFlow Plugin Rules

When the user invokes any RepoFlow command or asks to manage local development servers, LAN mobile testing, or GitHub synchronization:

- `/devstart`: Call `repoflow_start_server` with `lan: false` and the active workspace path. If `needsCustomCommand` is returned, ask the user for their development command and save it via `repoflow_configure_project`.
- `/devstart --lan`: Call `repoflow_start_server` with `lan: true` and the active workspace path. Always show the Desktop URL, Mobile LAN URL, and the same-Wi-Fi security notice. Never fabricate a LAN URL if LAN is unavailable.
- `/devstop`: Call `repoflow_stop_server` for the active workspace path.
- `/devstatus`: Call `repoflow_status` for the active workspace path.
- `/devsync`: Call `repoflow_sync` for the active workspace path (respecting `dryRun: false` for manual `/devsync`), and display the exact `🚀 Synced to GitHub` or `⚠️ GitHub Sync Failed` report returned by the tool. Never fabricate sync reports.
- `/devsetup`: Call `repoflow_open_dashboard` for the active workspace path to open the interactive onboarding and configuration UI.

First-time onboarding:
- If `repoflow_get_state` shows `globalConfig.onboardingCompleted === false`, guide the user through onboarding (and/or call `repoflow_open_dashboard`), explaining Local Development Server, Same-Wi-Fi Mobile Testing, and Automatic GitHub Synchronization, allowing independent configuration of each capability.
- For returning users (`onboardingCompleted === true`), do not repeat the full onboarding flow.
