# RepoFlow — Antigravity Automation Plugin

RepoFlow is a reusable Antigravity plugin that automates:

1. **Local Development Server Management** (`/devstart`, `/devstop`, `/devstatus`)
2. **Same-Wi-Fi Mobile LAN Testing** (`/devstart --lan`)
3. **Safe GitHub Synchronization** (`/devsync` + configurable `automatic`, `approval`, and `manual` modes)

## Architecture

RepoFlow uses Antigravity's native plugin architecture (`plugin.json`, `mcp_config.json`, `hooks.json`, `rules/AGENTS.md`, `skills/`, and an interactive MCP App UI `ui://repoflow/dashboard.html`).

- **MCP Server (`src/server.mjs`)**: Long-running Stdio Node.js server managed by the Antigravity Language Server.
- **SessionStart Hook (`hooks/session-start.mjs`)**: Detects first-time vs. returning users and restores per-workspace context without repeating onboarding.
- **Interactive Control Center (`ui/app.html`)**: Self-contained MCP App UI for onboarding, server control, LAN URLs, and project overrides.

## Commands

- `/devstart` — Detect framework & port and start the local development server.
- `/devstart --lan` — Start the server bound to `0.0.0.0` with the reachable private IPv4 URL for phone testing on the same Wi-Fi.
- `/devstop` — Stop development servers started by RepoFlow.
- `/devstatus` — Show server, LAN, Git repository/branch, and sync status.
- `/devsync` — Safely commit and push eligible changes to the active GitHub branch.
- `/devsetup` — Open the interactive onboarding and configuration UI.

## Known Limitations

- **Slash command routing**: Antigravity plugins do not register native CLI slash-command parsers directly into the chat input box; `/devstart`, `/devsync`, etc. are routed via `rules/AGENTS.md`, `skills/`, and `suggestedPrompts` to RepoFlow's MCP tools.
- **LAN isolation & firewalls**: On networks with AP/client isolation (e.g. guest/corporate Wi-Fi) or strict Windows Defender Firewall rules, RepoFlow will not disable your firewall or create rules automatically; it reports the actual network/reachability status and troubleshooting steps.
- **Node.js requirement**: Requires Node.js (`>=18`) installed at `C:\Program Files\nodejs\node.exe` (or configured in `mcp_config.json`).
