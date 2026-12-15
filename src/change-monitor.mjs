import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { normalizeWorkspaceKey } from './config.mjs';
import { runGit } from './git-detector.mjs';

const IGNORED_PATH_SEGMENTS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.astro',
  'coverage',
  '.cache',
  '.turbo',
  '__pycache__',
]);

const TEMP_FILE_PATTERNS = [/\.tmp$/i, /\.swp$/i, /\.swo$/i, /~$/, /^\.#/];

export function shouldIgnoreRelPath(relPath) {
  if (!relPath) return true;
  const normalized = relPath.replace(/\\/g, '/');
  const segments = normalized.split('/');
  if (segments.some((s) => IGNORED_PATH_SEGMENTS.has(s))) return true;
  const base = segments[segments.length - 1];
  if (TEMP_FILE_PATTERNS.some((re) => re.test(base))) return true;
  return false;
}

export class ChangeMonitor extends EventEmitter {
  constructor({ configStore, syncEngine, logger }) {
    super();
    this.configStore = configStore;
    this.syncEngine = syncEngine;
    this.logger = logger;
    /** @type {Map<string, object>} */
    this.watchers = new Map();
    /** @type {Map<string, object>} */
    this.lastResults = new Map();
  }

  getStatus(workspacePath) {
    const key = normalizeWorkspaceKey(workspacePath);
    const entry = this.watchers.get(key);
    const last = this.lastResults.get(key) || null;
    return {
      watching: Boolean(entry),
      pendingFiles: entry ? Array.from(entry.pendingFiles) : [],
      lastSync: last,
    };
  }

  startWatching(workspacePath) {
    const resolved = path.resolve(workspacePath);
    const key = normalizeWorkspaceKey(resolved);
    if (this.watchers.has(key)) {
      return { watching: true, alreadyWatching: true };
    }

    const state = {
      workspacePath: resolved,
      pendingFiles: new Set(),
      timer: null,
      watcher: null,
    };

    try {
      state.watcher = fs.watch(resolved, { recursive: true }, (_eventType, filename) => {
        if (!filename) return;
        const rel = filename.toString().replace(/\\/g, '/');
        if (shouldIgnoreRelPath(rel)) return;

        state.pendingFiles.add(rel);
        this._scheduleFlush(key, state);
      });

      state.watcher.on('error', (err) => {
        this.logger.warn('File watcher error', { workspacePath: resolved, error: err.message });
      });

      this.watchers.set(key, state);
      this.logger.info('Started workspace file watcher', { workspacePath: resolved });
      return { watching: true };
    } catch (err) {
      this.logger.warn('Could not start recursive file watcher', {
        workspacePath: resolved,
        error: err.message,
      });
      return { watching: false, error: err.message };
    }
  }

  _scheduleFlush(key, state) {
    if (state.timer) clearTimeout(state.timer);
    const effective = this.configStore.getEffectiveConfig(state.workspacePath);
    const debounceMs = Math.max(2000, effective.debounceMs || 15000);

    state.timer = setTimeout(() => {
      this._flushBatch(key, state).catch((err) => {
        this.logger.error('Batch flush error', { error: err.message });
      });
    }, debounceMs);
    state.timer.unref?.();
  }

  async _flushBatch(key, state) {
    const files = Array.from(state.pendingFiles);
    state.pendingFiles.clear();
    if (files.length === 0) return;

    const effective = this.configStore.getEffectiveConfig(state.workspacePath);
    if (!effective.githubSyncEnabled) return;

    // Filter out gitignored files using `git check-ignore`
    const eligible = [];
    for (const f of files) {
      const check = await runGit(state.workspacePath, ['check-ignore', '-q', f]);
      if (!check.ok) {
        eligible.push(f);
      }
    }
    if (eligible.length === 0) return;

    if (effective.syncMode === 'manual') {
      this.lastResults.set(key, {
        status: 'pending_manual',
        files: eligible,
        ts: new Date().toISOString(),
      });
      return;
    }

    if (effective.syncMode === 'approval') {
      const preview = await this.syncEngine.sync(state.workspacePath, {
        onlyPaths: eligible,
        dryRun: true,
      });
      this.lastResults.set(key, {
        status: 'awaiting_approval',
        preview,
        ts: new Date().toISOString(),
      });
      this.emit('approval-required', { workspacePath: state.workspacePath, preview });
      return;
    }

    // Automatic mode
    const result = await this.syncEngine.sync(state.workspacePath, {
      onlyPaths: eligible,
      dryRun: false,
    });
    this.lastResults.set(key, {
      status: result.ok ? (result.noChanges ? 'clean' : 'synced') : 'failed',
      result,
      ts: new Date().toISOString(),
    });
    this.emit('sync-completed', { workspacePath: state.workspacePath, result });
  }

  stopWatching(workspacePath) {
    const key = normalizeWorkspaceKey(workspacePath);
    const state = this.watchers.get(key);
    if (!state) return false;
    if (state.timer) clearTimeout(state.timer);
    state.watcher?.close();
    this.watchers.delete(key);
    return true;
  }

  stopAll() {
    for (const key of Array.from(this.watchers.keys())) {
      const state = this.watchers.get(key);
      if (state) {
        if (state.timer) clearTimeout(state.timer);
        state.watcher?.close();
      }
      this.watchers.delete(key);
    }
  }
}
