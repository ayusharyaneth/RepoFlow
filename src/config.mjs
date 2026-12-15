import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export const DEFAULT_GLOBAL_CONFIG = {
  version: 1,
  onboardingCompleted: false,
  capabilities: {
    localServer: true,
    lanTesting: true,
    githubSync: true,
  },
  syncMode: 'approval', // 'automatic' | 'approval' | 'manual'
  debounceMs: 15000,
  notifications: {
    level: 'summary', // 'summary' | 'errors_only' | 'verbose'
  },
  defaultLanMode: false,
  autoStartOnOpen: false,
};

export const DEFAULT_PROJECT_CONFIG = {
  repoUrl: null,
  devCommand: null,
  preferredPort: null,
  frameworkOverride: null,
  lanHost: '0.0.0.0',
  syncMode: null, // null = inherit global
  githubSyncEnabled: null, // null = inherit global
  excludedPatterns: [],
  commitMessagePrefix: '',
  autoStartOnOpen: null,
};

export function resolveDefaultDataDir() {
  if (process.env.PLUGIN_DATA) return process.env.PLUGIN_DATA;
  return path.join(os.homedir(), '.gemini', 'config', 'plugin-data', 'repoflow');
}

export function normalizeWorkspaceKey(workspacePath) {
  const resolved = path.resolve(workspacePath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export class ConfigStore {
  constructor(dataDir = resolveDefaultDataDir()) {
    this.dataDir = dataDir;
    this.globalPath = path.join(this.dataDir, 'global.json');
    this.projectsPath = path.join(this.dataDir, 'projects.json');
    this.activeWorkspacePath = path.join(this.dataDir, 'active-workspace.json');
    fs.mkdirSync(this.dataDir, { recursive: true });
  }

  _readJson(filePath, fallback) {
    try {
      if (!fs.existsSync(filePath)) return structuredClone(fallback);
      const raw = fs.readFileSync(filePath, 'utf8');
      if (!raw.trim()) return structuredClone(fallback);
      return JSON.parse(raw);
    } catch {
      return structuredClone(fallback);
    }
  }

  _writeJsonAtomic(filePath, data) {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
    fs.renameSync(tmpPath, filePath);
  }

  getGlobal() {
    const stored = this._readJson(this.globalPath, {});
    return {
      ...DEFAULT_GLOBAL_CONFIG,
      ...stored,
      capabilities: {
        ...DEFAULT_GLOBAL_CONFIG.capabilities,
        ...(stored.capabilities || {}),
      },
      notifications: {
        ...DEFAULT_GLOBAL_CONFIG.notifications,
        ...(stored.notifications || {}),
      },
    };
  }

  updateGlobal(patch) {
    const current = this.getGlobal();
    const next = {
      ...current,
      ...patch,
      capabilities: {
        ...current.capabilities,
        ...(patch.capabilities || {}),
      },
      notifications: {
        ...current.notifications,
        ...(patch.notifications || {}),
      },
      updatedAt: new Date().toISOString(),
    };
    this._writeJsonAtomic(this.globalPath, next);
    return next;
  }

  getAllProjects() {
    return this._readJson(this.projectsPath, {});
  }

  getLastWorkspace() {
    const data = this._readJson(this.activeWorkspacePath, {});
    return typeof data.workspacePath === 'string' && data.workspacePath.trim()
      ? data.workspacePath.trim()
      : null;
  }

  setLastWorkspace(workspacePath) {
    if (!workspacePath || typeof workspacePath !== 'string' || !workspacePath.trim()) return null;
    const resolved = path.resolve(workspacePath.trim());
    this._writeJsonAtomic(this.activeWorkspacePath, {
      workspacePath: resolved,
      updatedAt: new Date().toISOString(),
    });
    return resolved;
  }

  getProject(workspacePath) {
    if (!workspacePath) return { ...DEFAULT_PROJECT_CONFIG };
    const all = this.getAllProjects();
    const key = normalizeWorkspaceKey(workspacePath);
    const stored = all[key] || {};
    return {
      ...DEFAULT_PROJECT_CONFIG,
      ...stored,
      workspacePath: stored.workspacePath || path.resolve(workspacePath),
    };
  }

  updateProject(workspacePath, patch) {
    if (!workspacePath) throw new Error('workspacePath is required');
    const all = this.getAllProjects();
    const key = normalizeWorkspaceKey(workspacePath);
    const current = this.getProject(workspacePath);
    const next = {
      ...current,
      ...patch,
      workspacePath: path.resolve(workspacePath),
      updatedAt: new Date().toISOString(),
    };
    all[key] = next;
    this._writeJsonAtomic(this.projectsPath, all);
    return next;
  }

  getEffectiveConfig(workspacePath) {
    const global = this.getGlobal();
    const project = this.getProject(workspacePath);
    return {
      global,
      project,
      syncMode: project.syncMode || global.syncMode,
      githubSyncEnabled:
        project.githubSyncEnabled !== null
          ? project.githubSyncEnabled
          : global.capabilities.githubSync,
      localServerEnabled: global.capabilities.localServer,
      lanTestingEnabled: global.capabilities.lanTesting,
      debounceMs: global.debounceMs,
      lanHost: project.lanHost || '0.0.0.0',
    };
  }

  reset(scope = 'all', workspacePath = null) {
    if (scope === 'global' || scope === 'all') {
      this._writeJsonAtomic(this.globalPath, structuredClone(DEFAULT_GLOBAL_CONFIG));
    }
    if (scope === 'project' && workspacePath) {
      const all = this.getAllProjects();
      delete all[normalizeWorkspaceKey(workspacePath)];
      this._writeJsonAtomic(this.projectsPath, all);
    } else if (scope === 'all') {
      this._writeJsonAtomic(this.projectsPath, {});
    }
    return {
      global: this.getGlobal(),
      project: workspacePath ? this.getProject(workspacePath) : null,
    };
  }
}
