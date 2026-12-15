import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

function readStdin() {
  return new Promise((resolve) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      data += chunk;
    });
    process.stdin.on('end', () => resolve(data));
  });
}

function resolveDataDir() {
  if (process.env.PLUGIN_DATA) return process.env.PLUGIN_DATA;
  return path.join(os.homedir(), '.gemini', 'config', 'plugin-data', 'repoflow');
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

async function main() {
  const raw = await readStdin();
  let input = {};
  try {
    if (raw.trim()) input = JSON.parse(raw);
  } catch {
    input = {};
  }

  const dataDir = resolveDataDir();
  const globalCfg = readJsonSafe(path.join(dataDir, 'global.json'), {
    onboardingCompleted: false,
    syncMode: 'approval',
    capabilities: { localServer: true, lanTesting: true, githubSync: true },
  });

  const workspaces = Array.isArray(input.workspacePaths) ? input.workspacePaths : [];
  const activeWs = workspaces[0] || input.cwd || '';
  if (activeWs) {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(
        path.join(dataDir, 'active-workspace.json'),
        JSON.stringify({ workspacePath: path.resolve(activeWs), updatedAt: new Date().toISOString() }, null, 2) + '\n',
        'utf8'
      );
    } catch {
      // Ignore persistence errors in hook
    }
  }
  const projects = readJsonSafe(path.join(dataDir, 'projects.json'), {});
  const wsKey = activeWs
    ? process.platform === 'win32'
      ? path.resolve(activeWs).toLowerCase()
      : path.resolve(activeWs)
    : '';
  const projectCfg = wsKey ? projects[wsKey] || null : null;

  let systemMessage;
  if (!globalCfg.onboardingCompleted) {
    systemMessage = [
      'RepoFlow plugin is active (first-time setup pending).',
      'If the user starts working or runs /devsetup or /devstart, present the RepoFlow onboarding experience (or call `repoflow_open_dashboard`) explaining:',
      'A. Local Development Server, B. Same-Wi-Fi Mobile Testing, C. Automatic GitHub Synchronization.',
      'Allow enabling/disabling each capability independently and selecting sync mode (Automatic, Approval, Manual).',
    ].join(' ');
  } else {
    const projName = activeWs ? path.basename(activeWs) : 'current workspace';
    const syncMode = projectCfg?.syncMode || globalCfg.syncMode || 'approval';
    const customCmd = projectCfg?.devCommand ? `, devCommand="${projectCfg.devCommand}"` : '';
    systemMessage = `RepoFlow ready for ${projName} (syncMode=${syncMode}${customCmd}). Commands: /devstart, /devstart --lan, /devstop, /devstatus, /devsync, /devsetup.`;
  }

  process.stdout.write(
    JSON.stringify({
      injectSteps: [
        {
          systemMessage: {
            systemMessage,
          },
        },
      ],
    })
  );
}

main().catch(() => {
  process.stdout.write('{}');
});
