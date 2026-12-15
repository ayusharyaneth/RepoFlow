import { spawn } from 'node:child_process';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { detectProject, buildRunCommand, buildLanOptions } from './project-detector.mjs';
import { isPortOccupied } from './port-utils.mjs';
import { detectLanAddresses, getLanSecurityNotice } from './lan-detector.mjs';
import { normalizeWorkspaceKey } from './config.mjs';
import { inspectGitRepo } from './git-detector.mjs';

const READY_URL_REGEX = /(https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]|\d{1,3}(?:\.\d{1,3}){3}):(\d{2,5}))/i;
const READY_TEXT_REGEX = /\b(ready in|local:|listening on|started server|server running|compiled successfully)\b/i;

function resolveExecutable(bin) {
  if (process.platform === 'win32') {
    if (bin === 'npm.cmd' && process.env.ProgramFiles) {
      const candidate = path.join(process.env.ProgramFiles, 'nodejs', 'npm.cmd');
      return candidate;
    }
    if (bin === 'node' && process.env.ProgramFiles) {
      return process.execPath;
    }
  }
  return bin;
}

export class ServerManager extends EventEmitter {
  constructor({ configStore, logger }) {
    super();
    this.configStore = configStore;
    this.logger = logger;
    /** @type {Map<string, object>} */
    this.servers = new Map();
  }

  getServer(workspacePath) {
    if (!workspacePath) return null;
    return this.servers.get(normalizeWorkspaceKey(workspacePath)) || null;
  }

  listServers() {
    return Array.from(this.servers.values()).map((s) => ({
      workspacePath: s.workspacePath,
      projectName: s.projectName,
      framework: s.framework,
      pid: s.pid,
      port: s.port,
      lan: s.lan,
      lanUrl: s.lanUrl,
      localUrl: s.localUrl,
      status: s.status,
      startedAt: s.startedAt,
      exitCode: s.exitCode,
      lastError: s.lastError,
    }));
  }

  formatReport(record) {
    if (record.lan && record.lanUrl) {
      return [
        '🚀 Local Development Server',
        '',
        'Desktop:',
        record.localUrl,
        '',
        'Mobile:',
        record.lanUrl,
        '',
        'Status:',
        'LAN Accessible',
      ].join('\n');
    }

    return [
      '🚀 Development Server Started',
      '',
      `Project: ${record.projectName}`,
      `Framework: ${record.framework}`,
      `Local URL: ${record.localUrl}`,
      `Port: ${record.port}`,
      `Status: ${record.status === 'running' ? 'Running' : record.status}`,
    ].join('\n');
  }

  async start(workspacePath, options = {}) {
    const resolved = path.resolve(workspacePath);
    const key = normalizeWorkspaceKey(resolved);
    const lan = Boolean(options.lan);

    const existing = this.servers.get(key);
    if (existing && existing.status === 'running') {
      if (existing.lan === lan) {
        return {
          ok: true,
          alreadyRunning: true,
          server: existing,
          report: this.formatReport(existing),
        };
      }
      // Restart to switch between localhost and LAN mode
      await this.stop(resolved);
    }

    const effective = this.configStore.getEffectiveConfig(resolved);
    const configuredRepo = effective.project.repoUrl?.trim();
    if (!configuredRepo) {
      const gitInfo = await inspectGitRepo(resolved);
      if (!gitInfo.isGitRepo || !gitInfo.remote?.url) {
        return {
          ok: false,
          repoRequired: true,
          error:
            'Repository link is required before starting the local server. Enter a repo link in RepoFlow (/devsetup) or via repoflow_configure_project.',
        };
      }
    }

    const detection = detectProject(resolved, {
      ...effective.project,
      ...(options.devCommand ? { devCommand: options.devCommand } : {}),
      ...(options.port ? { preferredPort: options.port } : {}),
    });

    if (!detection.detected || detection.needsCustomCommand) {
      return {
        ok: false,
        needsCustomCommand: true,
        detection,
        error:
          detection.reason ||
          'Could not automatically detect the development command. Provide a custom devCommand via /devsetup or devCommand parameter.',
      };
    }

    const targetPort = options.port || detection.port || 3000;
    const occupancy = await isPortOccupied(targetPort, '127.0.0.1');
    if (occupancy.occupied) {
      return {
        ok: false,
        portConflict: true,
        port: targetPort,
        error: `Port ${targetPort} is already in use by another process. Stop the conflicting process or configure a different preferredPort (e.g. via repoflow_configure_project).`,
      };
    }

    let lanInfo = null;
    if (lan) {
      lanInfo = detectLanAddresses();
      if (!lanInfo.available) {
        return {
          ok: false,
          lanUnavailable: true,
          error: lanInfo.reason,
          lanInfo,
        };
      }
    }

    const lanHost = effective.lanHost || '0.0.0.0';
    let cmdBin;
    let cmdArgs;
    let spawnShell = false;
    const extraEnv = { ...process.env };
    if (process.platform === 'win32' && process.execPath) {
      const nodeDir = path.dirname(process.execPath);
      const pathKey = Object.keys(extraEnv).find((k) => k.toLowerCase() === 'path') || 'PATH';
      const currentPath = extraEnv[pathKey] || '';
      if (!currentPath.toLowerCase().includes(nodeDir.toLowerCase())) {
        extraEnv[pathKey] = `${nodeDir}${path.delimiter}${currentPath}`;
      }
    }

    if (detection.customCommand) {
      cmdBin = detection.customCommand;
      cmdArgs = [];
      spawnShell = true;
      if (lan) {
        extraEnv.HOST = lanHost;
      }
    } else {
      const lanOpts = lan ? buildLanOptions(detection, detection.scriptText, lanHost) : { extraArgs: [], env: {} };
      const built = buildRunCommand(detection.packageManager, detection.scriptName, lanOpts.extraArgs);
      cmdBin = resolveExecutable(built.bin);
      cmdArgs = built.args;
      spawnShell = process.platform === 'win32' && cmdBin.endsWith('.cmd');
      if (spawnShell && cmdBin.includes(' ') && !cmdBin.startsWith('"')) {
        cmdBin = `"${cmdBin}"`;
      }
      Object.assign(extraEnv, lanOpts.env);
    }

    if (targetPort && !extraEnv.PORT) {
      extraEnv.PORT = String(targetPort);
    }

    this.logger.info('Starting dev server', {
      workspacePath: resolved,
      cmdBin,
      cmdArgs,
      port: targetPort,
      lan,
    });

    const child = spawn(cmdBin, cmdArgs, {
      cwd: resolved,
      env: extraEnv,
      shell: spawnShell,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    const record = {
      workspacePath: resolved,
      projectName: detection.projectName,
      framework: detection.framework,
      pid: child.pid,
      port: targetPort,
      lan,
      lanAddress: lanInfo?.primary?.address || null,
      lanUrl: lanInfo?.primary ? `http://${lanInfo.primary.address}:${targetPort}` : null,
      localUrl: `http://localhost:${targetPort}`,
      status: 'starting',
      startedAt: new Date().toISOString(),
      exitCode: null,
      lastError: null,
      logs: [],
      _process: child,
    };

    this.servers.set(key, record);

    const startupResult = await new Promise((resolve) => {
      let settled = false;
      const timeoutMs = options.startupTimeoutMs || 15000;

      const finish = (res) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(res);
      };

      const onOutput = (chunk) => {
        const text = chunk.toString('utf8');
        for (const line of text.split(/\r?\n/)) {
          if (!line.trim()) continue;
          record.logs.push(line);
          if (record.logs.length > 100) record.logs.shift();

          const urlMatch = line.match(READY_URL_REGEX);
          if (urlMatch) {
            const detectedPort = Number(urlMatch[2]);
            if (detectedPort && detectedPort !== record.port) {
              record.port = detectedPort;
              record.localUrl = `http://localhost:${detectedPort}`;
              if (record.lan && record.lanAddress) {
                record.lanUrl = `http://${record.lanAddress}:${detectedPort}`;
              }
            }
            record.status = 'running';
            finish({ ok: true });
          } else if (READY_TEXT_REGEX.test(line)) {
            record.status = 'running';
            finish({ ok: true });
          }
        }
      };

      child.stdout?.on('data', onOutput);
      child.stderr?.on('data', onOutput);

      child.once('error', (err) => {
        record.status = 'error';
        record.lastError = err.message;
        this.logger.error('Dev server spawn error', { error: err.message });
        finish({ ok: false, error: `Failed to start dev server: ${err.message}` });
      });

      child.once('exit', (code, signal) => {
        const wasRunning = record.status === 'running';
        record.status = 'stopped';
        record.exitCode = code;
        if (!settled) {
          const tail = record.logs.slice(-5).join(' | ');
          record.lastError = `Process exited during startup (code ${code}, signal ${signal || 'none'}).${tail ? ` Output: ${tail}` : ''}`;
          finish({
            ok: false,
            error: record.lastError,
            logs: record.logs.slice(-15),
          });
        } else if (wasRunning && !record._stopping) {
          record.status = 'crashed';
          record.lastError = `Dev server terminated unexpectedly (code ${code}).`;
          this.emit('unexpected-exit', record);
        }
      });

      const timer = setTimeout(async () => {
        // Fallback: check if the target port is now listening
        const check = await isPortOccupied(record.port, '127.0.0.1');
        if (check.occupied && child.exitCode === null) {
          record.status = 'running';
          finish({ ok: true });
        } else if (child.exitCode === null) {
          record.status = 'running';
          finish({ ok: true, unconfirmedReadiness: true });
        } else {
          finish({
            ok: false,
            error: 'Dev server did not become ready within timeout.',
            logs: record.logs.slice(-15),
          });
        }
      }, timeoutMs);
    });

    if (!startupResult.ok) {
      this.servers.delete(key);
      return startupResult;
    }

    return {
      ok: true,
      server: record,
      report: this.formatReport(record),
      securityNotice: lan ? getLanSecurityNotice(record.lanAddress, record.port) : null,
      lanCandidates: lan ? lanInfo.candidates : null,
    };
  }

  async stop(workspacePath) {
    const resolved = path.resolve(workspacePath);
    const key = normalizeWorkspaceKey(resolved);
    const record = this.servers.get(key);
    if (!record || !record._process) {
      return {
        ok: false,
        notFound: true,
        message: 'No development server started by RepoFlow is running for this workspace.',
      };
    }

    record._stopping = true;
    const child = record._process;

    await new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
      };

      child.once('exit', finish);

      if (process.platform === 'win32' && child.pid) {
        // Terminate process tree on Windows for processes started by RepoFlow
        const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
          stdio: 'ignore',
          windowsHide: true,
        });
        killer.once('exit', () => setTimeout(finish, 150));
      } else {
        child.kill('SIGTERM');
        setTimeout(() => {
          if (child.exitCode === null) child.kill('SIGKILL');
          finish();
        }, 2000);
      }
    });

    record.status = 'stopped';
    this.servers.delete(key);
    return {
      ok: true,
      projectName: record.projectName,
      port: record.port,
      message: `🛑 Stopped development server for ${record.projectName} (port ${record.port}).`,
    };
  }

  async stopAll() {
    const keys = Array.from(this.servers.keys());
    const results = [];
    for (const key of keys) {
      const rec = this.servers.get(key);
      if (rec) {
        results.push(await this.stop(rec.workspacePath));
      }
    }
    return results;
  }
}
