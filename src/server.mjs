import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { ConfigStore, resolveDefaultDataDir } from './config.mjs';
import { Logger } from './logger.mjs';
import { ServerManager } from './server-manager.mjs';
import { SyncEngine } from './sync-engine.mjs';
import { ChangeMonitor } from './change-monitor.mjs';
import { detectProject } from './project-detector.mjs';
import { detectLanAddresses } from './lan-detector.mjs';
import { configureGitRemote, inspectGitRepo } from './git-detector.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const UI_RESOURCE_URI = 'ui://repoflow/dashboard.html';

function parseArgs(argv) {
  const args = {};
  for (const item of argv) {
    if (item.startsWith('--data-dir=')) {
      args.dataDir = item.slice('--data-dir='.length);
    }
  }
  return args;
}

const cliArgs = parseArgs(process.argv.slice(2));
const dataDir = cliArgs.dataDir || resolveDefaultDataDir();
const logger = new Logger(dataDir);
const configStore = new ConfigStore(dataDir);
const serverManager = new ServerManager({ configStore, logger });
const syncEngine = new SyncEngine({ configStore, logger });
const changeMonitor = new ChangeMonitor({ configStore, syncEngine, logger });

function readDashboardHtml() {
  const overridePath = process.env.DEVFLOW_APP_HTML;
  const htmlPath = overridePath || path.join(PLUGIN_ROOT, 'ui', 'app.html');
  if (!fs.existsSync(htmlPath)) {
    return '<!doctype html><html><body><p>RepoFlow UI bundle not found.</p></body></html>';
  }
  return fs.readFileSync(htmlPath, 'utf8');
}

function resolveWorkspacePath(inputPath) {
  if (inputPath && typeof inputPath === 'string' && inputPath.trim()) {
    const resolved = path.resolve(inputPath.trim());
    if (resolved.toLowerCase() !== PLUGIN_ROOT.toLowerCase()) {
      configStore.setLastWorkspace(resolved);
    }
    return resolved;
  }
  if (process.env.ANTIGRAVITY_WORKSPACE_PATH) {
    const resolved = path.resolve(process.env.ANTIGRAVITY_WORKSPACE_PATH);
    if (resolved.toLowerCase() !== PLUGIN_ROOT.toLowerCase()) {
      configStore.setLastWorkspace(resolved);
    }
    return resolved;
  }
  const lastWs = configStore.getLastWorkspace();
  if (lastWs && fs.existsSync(lastWs)) {
    return lastWs;
  }
  return process.cwd();
}

async function buildFullState(workspacePath) {
  const resolved = resolveWorkspacePath(workspacePath);
  const effective = configStore.getEffectiveConfig(resolved);
  const detection = detectProject(resolved, effective.project);
  const lan = detectLanAddresses();
  const git = await inspectGitRepo(resolved);
  const server = serverManager.getServer(resolved);
  const monitor = changeMonitor.getStatus(resolved);

  return {
    workspacePath: resolved,
    globalConfig: effective.global,
    projectConfig: effective.project,
    effectiveSyncMode: effective.syncMode,
    githubSyncEnabled: effective.githubSyncEnabled,
    detection,
    lan,
    git,
    server: server
      ? {
          projectName: server.projectName,
          framework: server.framework,
          pid: server.pid,
          port: server.port,
          lan: server.lan,
          localUrl: server.localUrl,
          lanUrl: server.lanUrl,
          status: server.status,
          startedAt: server.startedAt,
        }
      : null,
    monitor,
  };
}

const TOOLS = [
  {
    name: 'repoflow_open_dashboard',
    title: 'RepoFlow Control Center',
    description:
      'Open the interactive RepoFlow onboarding, server control, LAN mobile testing, and GitHub synchronization dashboard.',
    inputSchema: {
      type: 'object',
      properties: {
        workspacePath: { type: 'string', description: 'Optional workspace directory path.' },
      },
    },
    _meta: {
      ui: { resourceUri: UI_RESOURCE_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'RepoFlow' },
          { type: 'global', title: 'RepoFlow' },
        ],
      },
    },
  },
  {
    name: 'repoflow_get_state',
    title: 'Get RepoFlow State',
    description:
      'Retrieve current global/project configuration, project framework detection, running server status, LAN interfaces, and Git repository status.',
    inputSchema: {
      type: 'object',
      properties: {
        workspacePath: { type: 'string', description: 'Workspace directory path.' },
      },
    },
    _meta: { ui: { visibility: ['app', 'model'] } },
  },
  {
    name: 'repoflow_save_onboarding',
    title: 'Save RepoFlow Onboarding & Global Settings',
    description:
      'Save first-time onboarding selections or update global RepoFlow settings (capabilities, syncMode, debounceMs, defaultLanMode).',
    inputSchema: {
      type: 'object',
      properties: {
        workspacePath: { type: 'string' },
        repoUrl: { type: ['string', 'null'] },
        onboardingCompleted: { type: 'boolean' },
        capabilities: {
          type: 'object',
          properties: {
            localServer: { type: 'boolean' },
            lanTesting: { type: 'boolean' },
            githubSync: { type: 'boolean' },
          },
        },
        syncMode: { type: 'string', enum: ['automatic', 'approval', 'manual'] },
        debounceMs: { type: 'number' },
        defaultLanMode: { type: 'boolean' },
        notificationsLevel: { type: 'string', enum: ['summary', 'errors_only', 'verbose'] },
      },
    },
    _meta: { ui: { visibility: ['app', 'model'] } },
  },
  {
    name: 'repoflow_configure_project',
    title: 'Configure Project Settings',
    description:
      'Update per-project settings (repoUrl, devCommand, preferredPort, frameworkOverride, syncMode, githubSyncEnabled, excludedPatterns, commitMessagePrefix).',
    inputSchema: {
      type: 'object',
      properties: {
        workspacePath: { type: 'string' },
        repoUrl: { type: ['string', 'null'] },
        devCommand: { type: ['string', 'null'] },
        preferredPort: { type: ['number', 'null'] },
        frameworkOverride: { type: ['string', 'null'] },
        syncMode: { type: ['string', 'null'], enum: ['automatic', 'approval', 'manual', null] },
        githubSyncEnabled: { type: ['boolean', 'null'] },
        excludedPatterns: { type: 'array', items: { type: 'string' } },
        commitMessagePrefix: { type: 'string' },
      },
      required: ['workspacePath'],
    },
    _meta: { ui: { visibility: ['app', 'model'] } },
  },
  {
    name: 'repoflow_reset_config',
    title: 'Reset RepoFlow Configuration',
    description: 'Reset global, project, or all RepoFlow settings.',
    inputSchema: {
      type: 'object',
      properties: {
        scope: { type: 'string', enum: ['global', 'project', 'all'] },
        workspacePath: { type: 'string' },
      },
    },
    _meta: { ui: { visibility: ['app', 'model'] } },
  },
  {
    name: 'repoflow_start_server',
    title: 'Start Development Server',
    description:
      'Detect project framework and start the local development server (/devstart) or LAN-accessible server (/devstart --lan).',
    inputSchema: {
      type: 'object',
      properties: {
        workspacePath: { type: 'string', description: 'Workspace directory path.' },
        lan: { type: 'boolean', description: 'Set true for same-Wi-Fi mobile testing (--lan).' },
        port: { type: 'number', description: 'Optional port override.' },
        devCommand: { type: 'string', description: 'Optional custom development command.' },
        repoUrl: { type: 'string', description: 'Optional repository link to configure before starting.' },
      },
    },
    _meta: { ui: { visibility: ['app', 'model'] } },
  },
  {
    name: 'repoflow_stop_server',
    title: 'Stop Development Server',
    description: 'Stop the development server started by RepoFlow for the workspace (/devstop).',
    inputSchema: {
      type: 'object',
      properties: {
        workspacePath: { type: 'string', description: 'Workspace directory path.' },
        all: { type: 'boolean', description: 'Stop all servers started by RepoFlow.' },
      },
    },
    _meta: { ui: { visibility: ['app', 'model'] } },
  },
  {
    name: 'repoflow_status',
    title: 'RepoFlow Status',
    description: 'Show running server status, LAN URL, Git repository/branch, and synchronization status (/devstatus).',
    inputSchema: {
      type: 'object',
      properties: {
        workspacePath: { type: 'string' },
      },
    },
    _meta: { ui: { visibility: ['app', 'model'] } },
  },
  {
    name: 'repoflow_sync',
    title: 'Synchronize to GitHub',
    description:
      'Inspect pending changes, run safety checks, commit, and push to the active GitHub repository and branch (/devsync).',
    inputSchema: {
      type: 'object',
      properties: {
        workspacePath: { type: 'string' },
        dryRun: { type: 'boolean', description: 'Preview changes without committing/pushing.' },
        commitMessage: { type: 'string', description: 'Optional commit message override.' },
      },
    },
    _meta: { ui: { visibility: ['app', 'model'] } },
  },
  {
    name: 'repoflow_watch_workspace',
    title: 'Toggle Workspace Change Watcher',
    description: 'Start or stop watching workspace file changes for automatic/approval GitHub synchronization.',
    inputSchema: {
      type: 'object',
      properties: {
        workspacePath: { type: 'string' },
        action: { type: 'string', enum: ['start', 'stop'] },
      },
    },
    _meta: { ui: { visibility: ['app', 'model'] } },
  },
];

async function handleToolCall(name, args = {}) {
  const ws = resolveWorkspacePath(args.workspacePath);

  switch (name) {
    case 'repoflow_open_dashboard': {
      const state = await buildFullState(ws);
      const summary = state.globalConfig.onboardingCompleted
        ? `RepoFlow Control Center opened for ${path.basename(ws)} (sync mode: ${state.effectiveSyncMode}).`
        : 'RepoFlow First-Time Onboarding opened. Please configure your preferred capabilities and sync mode.';
      return {
        content: [{ type: 'text', text: summary }],
        structuredContent: state,
      };
    }

    case 'repoflow_get_state': {
      const state = await buildFullState(ws);
      return {
        content: [{ type: 'text', text: JSON.stringify(state, null, 2) }],
        structuredContent: state,
      };
    }

    case 'repoflow_save_onboarding': {
      const patch = {};
      if (typeof args.onboardingCompleted === 'boolean') {
        patch.onboardingCompleted = args.onboardingCompleted;
      }
      if (args.capabilities) patch.capabilities = args.capabilities;
      if (args.syncMode) patch.syncMode = args.syncMode;
      if (typeof args.debounceMs === 'number') patch.debounceMs = args.debounceMs;
      if (typeof args.defaultLanMode === 'boolean') patch.defaultLanMode = args.defaultLanMode;
      if (args.notificationsLevel) patch.notifications = { level: args.notificationsLevel };

      let repoResult = null;
      if (typeof args.repoUrl === 'string' && args.repoUrl.trim()) {
        repoResult = await configureGitRemote(ws, args.repoUrl);
        if (!repoResult.ok) {
          return {
            content: [{ type: 'text', text: repoResult.error }],
            isError: true,
          };
        }
        configStore.updateProject(ws, { repoUrl: repoResult.url });
      }

      const updated = configStore.updateGlobal(patch);
      return {
        content: [
          {
            type: 'text',
            text: `RepoFlow global settings saved. Onboarding completed: ${updated.onboardingCompleted}. Sync mode: ${updated.syncMode}.${repoResult ? ` Repository set to ${repoResult.url}.` : ''}`,
          },
        ],
        structuredContent: { globalConfig: updated },
      };
    }

    case 'repoflow_configure_project': {
      const patch = {};
      if (Object.prototype.hasOwnProperty.call(args, 'repoUrl')) {
        const rawUrl = typeof args.repoUrl === 'string' ? args.repoUrl.trim() : '';
        if (rawUrl) {
          const remoteRes = await configureGitRemote(ws, rawUrl);
          if (!remoteRes.ok) {
            return {
              content: [{ type: 'text', text: remoteRes.error }],
              structuredContent: remoteRes,
              isError: true,
            };
          }
          patch.repoUrl = remoteRes.url;
        } else {
          patch.repoUrl = null;
        }
      }
      for (const key of [
        'devCommand',
        'preferredPort',
        'frameworkOverride',
        'syncMode',
        'githubSyncEnabled',
        'excludedPatterns',
        'commitMessagePrefix',
      ]) {
        if (Object.prototype.hasOwnProperty.call(args, key)) {
          patch[key] = args[key];
        }
      }
      const updated = configStore.updateProject(ws, patch);
      const git = await inspectGitRepo(ws);
      return {
        content: [
          {
            type: 'text',
            text: patch.repoUrl
              ? `Repository updated to ${patch.repoUrl} and project settings saved for ${ws}.`
              : `Project settings updated for ${ws}.`,
          },
        ],
        structuredContent: { projectConfig: updated, git },
      };
    }

    case 'repoflow_reset_config': {
      const res = configStore.reset(args.scope || 'all', ws);
      return {
        content: [{ type: 'text', text: `Configuration reset (${args.scope || 'all'}).` }],
        structuredContent: res,
      };
    }

    case 'repoflow_start_server': {
      if (typeof args.repoUrl === 'string' && args.repoUrl.trim()) {
        const remoteRes = await configureGitRemote(ws, args.repoUrl);
        if (!remoteRes.ok) {
          return {
            content: [{ type: 'text', text: remoteRes.error }],
            structuredContent: remoteRes,
            isError: true,
          };
        }
        configStore.updateProject(ws, { repoUrl: remoteRes.url });
      }
      const effective = configStore.getEffectiveConfig(ws);
      if (!effective.localServerEnabled && !args.lan) {
        return {
          content: [{ type: 'text', text: 'Local Development Server capability is disabled in RepoFlow settings.' }],
          isError: true,
        };
      }
      if (args.lan && !effective.lanTestingEnabled) {
        return {
          content: [{ type: 'text', text: 'Same-Wi-Fi Mobile Testing capability is disabled in RepoFlow settings.' }],
          isError: true,
        };
      }
      const res = await serverManager.start(ws, {
        lan: Boolean(args.lan),
        port: args.port,
        devCommand: args.devCommand,
      });

      if (res.ok && effective.githubSyncEnabled && effective.syncMode !== 'manual') {
        changeMonitor.startWatching(ws);
      }

      if (!res.ok) {
        return {
          content: [{ type: 'text', text: res.error || 'Failed to start development server.' }],
          structuredContent: res,
          isError: true,
        };
      }

      const textParts = [res.report];
      if (res.securityNotice) {
        textParts.push('', `⚠️ ${res.securityNotice.warning}`, res.securityNotice.sameWifiNote);
      }
      return {
        content: [{ type: 'text', text: textParts.join('\n') }],
        structuredContent: res,
      };
    }

    case 'repoflow_stop_server': {
      if (args.all) {
        const results = await serverManager.stopAll();
        return {
          content: [{ type: 'text', text: `Stopped ${results.length} development server(s).` }],
          structuredContent: { results },
        };
      }
      const res = await serverManager.stop(ws);
      return {
        content: [{ type: 'text', text: res.message }],
        structuredContent: res,
      };
    }

    case 'repoflow_status': {
      const state = await buildFullState(ws);
      const lines = [
        `Project: ${state.detection.projectName || path.basename(ws)}`,
        `Framework: ${state.detection.framework || 'Unknown'}`,
        `Local Server: ${state.server ? `${state.server.status} (${state.server.localUrl})` : 'Stopped'}`,
        `LAN Mobile URL: ${state.server?.lanUrl || (state.lan.primary ? `Ready on http://${state.lan.primary.address}:${state.detection.port || 3000} (start with /devstart --lan)` : 'Unavailable')}`,
        `GitHub Repo: ${state.git.isGitRepo ? `${state.git.remote?.owner || '?'}/${state.git.remote?.repo || '?'} (${state.git.branch})` : 'Not a Git repository'}`,
        `Sync Mode: ${state.effectiveSyncMode} (watcher: ${state.monitor.watching ? 'active' : 'inactive'})`,
        `Pending Local Changes: ${state.git.isGitRepo ? state.git.changes.length : 0}`,
      ];
      return {
        content: [{ type: 'text', text: lines.join('\n') }],
        structuredContent: state,
      };
    }

    case 'repoflow_sync': {
      const res = await syncEngine.sync(ws, {
        dryRun: Boolean(args.dryRun),
        commitMessage: args.commitMessage,
      });
      const text = res.report || res.message || JSON.stringify(res, null, 2);
      return {
        content: [{ type: 'text', text }],
        structuredContent: res,
        isError: !res.ok,
      };
    }

    case 'repoflow_watch_workspace': {
      if (args.action === 'stop') {
        const stopped = changeMonitor.stopWatching(ws);
        return {
          content: [{ type: 'text', text: stopped ? `Stopped watching ${ws}.` : `Watcher was not active for ${ws}.` }],
          structuredContent: { watching: false },
        };
      }
      const effective = configStore.getEffectiveConfig(ws);
      if (!effective.project.repoUrl?.trim()) {
        const git = await inspectGitRepo(ws);
        if (!git.isGitRepo || !git.remote?.url) {
          return {
            content: [
              {
                type: 'text',
                text: 'Repository link is required before watching workspace. Enter a repo link in RepoFlow (/devsetup).',
              },
            ],
            isError: true,
          };
        }
      }
      const started = changeMonitor.startWatching(ws);
      return {
        content: [
          {
            type: 'text',
            text: started.watching ? `Watching ${ws} for saved changes.` : `Failed to watch ${ws}: ${started.error}`,
          },
        ],
        structuredContent: started,
        isError: !started.watching,
      };
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

function sendJson(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

async function handleRequest(msg) {
  const { id, method, params } = msg;

  // Notifications have no id
  if (id === undefined || id === null) {
    return;
  }

  try {
    let result;
    switch (method) {
      case 'initialize':
        result = {
          protocolVersion: params?.protocolVersion || '2025-03-26',
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
          },
          serverInfo: {
            name: 'repoflow',
            version: '1.0.0',
          },
        };
        break;

      case 'ping':
        result = {};
        break;

      case 'tools/list':
        result = { tools: TOOLS };
        break;

      case 'tools/call':
        result = await handleToolCall(params?.name, params?.arguments || {});
        break;

      case 'resources/list':
        result = {
          resources: [
            {
              uri: UI_RESOURCE_URI,
              name: 'RepoFlow Dashboard',
              description: 'Interactive onboarding, local/LAN dev server control, and GitHub sync dashboard.',
              mimeType: 'text/html;profile=mcp-app',
            },
          ],
        };
        break;

      case 'resources/read':
        if (params?.uri !== UI_RESOURCE_URI) {
          throw new Error(`Resource not found: ${params?.uri}`);
        }
        result = {
          contents: [
            {
              uri: UI_RESOURCE_URI,
              mimeType: 'text/html;profile=mcp-app',
              text: readDashboardHtml(),
              _meta: {
                ui: { prefersBorder: false },
                'com.google.antigravity/ui': { scrollable: false },
              },
            },
          ],
        };
        break;

      default:
        sendJson({
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Method not found: ${method}` },
        });
        return;
    }

    sendJson({ jsonrpc: '2.0', id, result });
  } catch (err) {
    logger.error('RPC error', { method, error: err.message });
    sendJson({
      jsonrpc: '2.0',
      id,
      error: { code: -32603, message: err.message },
    });
  }
}

let inFlightRequests = 0;
let stdinClosed = false;

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const msg = JSON.parse(trimmed);
    inFlightRequests++;
    Promise.resolve(handleRequest(msg)).finally(() => {
      inFlightRequests--;
      if (stdinClosed && inFlightRequests === 0) {
        shutdown();
      }
    });
  } catch (err) {
    logger.error('Invalid JSON-RPC line', { error: err.message });
  }
});

async function shutdown() {
  changeMonitor.stopAll();
  await serverManager.stopAll();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
rl.on('close', () => {
  stdinClosed = true;
  if (inFlightRequests === 0) {
    shutdown();
  }
});
