<div align="center">

# ✦ RepoFlow

### Automate your local dev loop. Test on mobile. Sync to GitHub safely.

A reusable **Antigravity plugin** that automates local development server management, same-Wi-Fi mobile LAN testing, and safe GitHub synchronization across your projects.

<p>
  <img src="https://img.shields.io/badge/Platform-Antigravity%20Plugin-0284C7?style=flat-square" alt="Antigravity Plugin"/>
  <img src="https://img.shields.io/badge/Runtime-Node.js%20%E2%89%A518-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js"/>
  <img src="https://img.shields.io/badge/Protocol-MCP%20%2B%20MCP%20Apps-6366F1?style=flat-square" alt="MCP + MCP Apps"/>
  <img src="https://img.shields.io/badge/Tests-7%2F7%20Passing-22C55E?style=flat-square" alt="Tests Passing"/>
</p>

[✨ Overview](#-overview) · [🧩 Capabilities](#-capabilities) · [⌨️ Commands](#%EF%B8%8F-commands) · [🛡️ Sync Safety](#%EF%B8%8F-github-sync--safety) · [🏗️ Architecture](#%EF%B8%8F-architecture) · [📦 Installation](#-installation)

</div>

---

## ✨ Overview

**RepoFlow** eliminates repetitive project setup across Antigravity workspaces. On first launch, an interactive onboarding dashboard lets you independently enable the capabilities you want and pick your synchronization mode. On every subsequent session, RepoFlow restores your global and per-project configuration automatically and exposes single-command workflows.

- **Zero runtime dependencies** — pure Node.js (`>=18`) built-in modules for the MCP server, file watcher, port checker, and Git engine.
- **Interactive Control Center** — self-contained MCP App UI (`ui://repoflow/dashboard.html`) embedded directly in Antigravity.
- **Safe by default** — never force-pushes, never commits `.env` or secret tokens, never modifies your firewall, and never terminates unrelated processes.

---

## 🧩 Capabilities

| Area | What RepoFlow Does |
| :--- | :--- |
| 🚀 **Local Dev Server** | Inspects `package.json`, lockfiles (`npm`, `pnpm`, `yarn`, `bun`), and framework configs (Next.js, Vite, Astro, SvelteKit, Nuxt, Angular, Vue, React, Node.js, Django). Checks port availability, starts the server, monitors readiness output, prevents duplicates, and stops only processes it owns. |
| 📱 **Same-Wi-Fi Mobile Testing** | Opt-in LAN mode (`--lan`) detects active private IPv4 interfaces (prioritizing Wi-Fi/Ethernet over virtual adapters like WSL/Hyper-V), binds `0.0.0.0` using framework-specific flags (`-H`, `--host`, or `HOST`), and displays both Desktop and Mobile URLs with a security notice. |
| 🔄 **GitHub Synchronization** | Watches saved workspace changes with a configurable quiet-period debounce, respects `.gitignore`, blocks secrets/binaries/oversized files, verifies remote state before pushing, and outputs exact commit & diff reports. |

---

## ⌨️ Commands

| Command | Action |
| :--- | :--- |
| `/devstart` | Detect framework & port and start the local development server. |
| `/devstart --lan` | Start the server bound to `0.0.0.0` with a reachable private IPv4 URL for phone testing on the same Wi-Fi. |
| `/devstop` | Stop the development server started by RepoFlow for the active workspace. |
| `/devstatus` | Show running server status, LAN URL, Git repository/branch, pending changes, and active sync mode. |
| `/devsync` | Safely stage, commit, and push eligible changes to the active GitHub remote and branch. |
| `/devsetup` | Open the interactive RepoFlow onboarding and per-project configuration dashboard. |

---

## 🛡️ GitHub Sync & Safety

RepoFlow supports three synchronization modes, configurable globally during onboarding and overridable per project:

1. **Approval** *(default)* — Stages/previews eligible changes after the quiet period and waits for confirmation before committing and pushing.
2. **Automatic** — Batches saved changes over the configured quiet period, runs safety checks, and commits & pushes automatically.
3. **Manual** — Only synchronizes when `/devsync` is explicitly invoked.

### Built-in Safety Guardrails
- **Sensitive file & secret blocking**: Blocks `.env` / `.env.*` (while allowing `.env.example`, `.env.sample`, `.env.template`), `*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa`, `id_ed25519`, credential JSONs, binary files, files `> 5 MB`, and common secret token patterns (`ghp_`, `github_pat_`, `AKIA`, private key headers, etc.).
- **Branch & remote protection**: Never force-pushes, never resets or amends commits, stops on detached `HEAD` or merge conflicts, and pauses safely if the remote branch has advanced ahead of local.
- **Exact reporting**: Every sync reports the actual repository, branch, short commit hash, added/modified/deleted files, line diff counts, and remote tracking status—or an explicit `⚠️ GitHub Sync Failed` diagnostic.

---

## 🏗️ Architecture

```text
repoflow/
├── plugin.json                  # Antigravity plugin manifest & suggested prompts
├── mcp_config.json              # Stdio MCP server configuration (${PLUGIN_ROOT}, ${PLUGIN_DATA})
├── hooks.json                   # SessionStart lifecycle hook
├── hooks/session-start.mjs      # First-run vs returning-user workspace context injector
├── rules/AGENTS.md              # Command routing & onboarding rules
├── skills/                      # Progressive-disclosure skills (/devstart, /devstop, /devstatus, /devsync, /devsetup, onboarding)
├── ui/app.html                  # Self-contained MCP App Control Center (@modelcontextprotocol/ext-apps)
├── src/
│   ├── server.mjs               # MCP JSON-RPC 2.0 Stdio server (10 tools + ui:// resource)
│   ├── config.mjs               # Atomic global & per-project persistence in ${PLUGIN_DATA}
│   ├── project-detector.mjs     # Framework, lockfile, script, and port detection
│   ├── server-manager.mjs       # Child process lifecycle, readiness detection & cleanup
│   ├── lan-detector.mjs         # Private IPv4 interface scoring & LAN security notices
│   ├── port-utils.mjs           # TCP port occupancy checks
│   ├── git-detector.mjs         # Repo root, HTTPS/SSH remote, branch & ahead/behind inspection
│   ├── sensitive-check.mjs      # Secret, binary, and file-size safety scanner
│   ├── change-monitor.mjs       # Debounced fs.watch workspace monitor
│   ├── sync-engine.mjs          # Safe staging, commit, push, and structured reporting
│   └── logger.mjs               # Structured stderr + file logging
└── test/                        # Node.js built-in test runner suite (node --test)
```

---

## 📦 Installation

### Local Plugin Install (Windows)
Clone this repository directly into your Antigravity plugins directory:

```powershell
git clone https://github.com/ayusharyaneth/RepoFlow.git "$env:USERPROFILE\.gemini\config\plugins\repoflow"
```

Validate the plugin manifest and components with the Antigravity CLI:

```powershell
agy plugin validate "$env:USERPROFILE\.gemini\config\plugins\repoflow" --strict --json
```

Run the automated test suite:

```powershell
node --test "$env:USERPROFILE\.gemini\config\plugins\repoflow\test\*.test.mjs"
```

---

## ⚠️ Known Limitations

- **Slash command routing**: Antigravity plugins route `/devstart`, `/devstop`, `/devstatus`, `/devsync`, and `/devsetup` through `rules/AGENTS.md`, `skills/`, and `suggestedPrompts` rather than native CLI parser hooks.
- **LAN isolation & firewalls**: On Wi-Fi networks with AP/client isolation or strict firewall rules, RepoFlow never disables your firewall or adds rules automatically; it reports the actual reachability state and troubleshooting steps.
- **Node.js path**: `mcp_config.json` and `hooks.json` invoke `C:\Program Files\nodejs\node.exe` by default on Windows. Update those paths if your Node.js binary is installed elsewhere.
