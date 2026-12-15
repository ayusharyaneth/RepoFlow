import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export async function runGit(cwd, args, options = {}) {
  try {
    const { stdout, stderr } = await execFileAsync('git', args, {
      cwd,
      maxBuffer: 10 * 1024 * 1024,
      windowsHide: true,
      ...options,
    });
    return { ok: true, stdout: stdout.trimEnd(), stderr: stderr.trimEnd(), code: 0 };
  } catch (err) {
    return {
      ok: false,
      stdout: (err.stdout || '').toString().trimEnd(),
      stderr: (err.stderr || err.message || '').toString().trimEnd(),
      code: typeof err.code === 'number' ? err.code : 1,
    };
  }
}

export function parseGitHubRemote(remoteUrl) {
  if (!remoteUrl) return null;
  const trimmed = remoteUrl.trim();

  // HTTPS: https://github.com/owner/repo.git or https://github.com/owner/repo
  const httpsMatch = trimmed.match(/^https?:\/\/([^/]+)\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/i);
  if (httpsMatch) {
    return {
      host: httpsMatch[1],
      owner: httpsMatch[2],
      repo: httpsMatch[3],
      protocol: 'https',
      isGitHub: /github\.com$/i.test(httpsMatch[1]),
      url: trimmed,
    };
  }

  // SSH SCP-like: git@github.com:owner/repo.git
  const sshScpMatch = trimmed.match(/^[^@]+@([^:]+):([^/]+)\/([^/]+?)(?:\.git)?$/i);
  if (sshScpMatch) {
    return {
      host: sshScpMatch[1],
      owner: sshScpMatch[2],
      repo: sshScpMatch[3],
      protocol: 'ssh',
      isGitHub: /github\.com$/i.test(sshScpMatch[1]),
      url: trimmed,
    };
  }

  // SSH URL: ssh://git@github.com/owner/repo.git
  const sshUrlMatch = trimmed.match(/^ssh:\/\/(?:[^@]+@)?([^/]+)\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/i);
  if (sshUrlMatch) {
    return {
      host: sshUrlMatch[1],
      owner: sshUrlMatch[2],
      repo: sshUrlMatch[3],
      protocol: 'ssh',
      isGitHub: /github\.com$/i.test(sshUrlMatch[1]),
      url: trimmed,
    };
  }

  return null;
}

export async function inspectGitRepo(workspacePath) {
  const topRes = await runGit(workspacePath, ['rev-parse', '--show-toplevel']);
  if (!topRes.ok || !topRes.stdout) {
    return {
      isGitRepo: false,
      reason: 'This workspace is not a Git repository.',
    };
  }

  const repoRoot = topRes.stdout.trim();

  // Check branch / detached HEAD
  const branchRes = await runGit(repoRoot, ['symbolic-ref', '--short', 'HEAD']);
  const detachedHead = !branchRes.ok;
  const branch = branchRes.ok ? branchRes.stdout.trim() : null;

  const headRes = await runGit(repoRoot, ['rev-parse', 'HEAD']);
  const hasCommits = headRes.ok;
  const headCommit = headRes.ok ? headRes.stdout.trim() : null;
  const headShort = headCommit ? headCommit.slice(0, 7) : null;

  // Remotes
  const remotesRes = await runGit(repoRoot, ['remote', '-v']);
  const remotes = [];
  if (remotesRes.ok && remotesRes.stdout) {
    const seen = new Set();
    for (const line of remotesRes.stdout.split(/\r?\n/)) {
      const m = line.match(/^(\S+)\s+(\S+)\s+\((fetch|push)\)$/);
      if (!m) continue;
      const [, name, url, kind] = m;
      if (kind !== 'push') continue;
      if (seen.has(name)) continue;
      seen.add(name);
      const parsed = parseGitHubRemote(url);
      remotes.push({ name, url, parsed });
    }
  }

  // Prefer 'origin' if GitHub, else first GitHub remote, else origin
  const githubRemote =
    remotes.find((r) => r.name === 'origin' && r.parsed?.isGitHub) ||
    remotes.find((r) => r.parsed?.isGitHub) ||
    remotes.find((r) => r.name === 'origin') ||
    remotes[0] ||
    null;

  // Upstream tracking branch
  let upstream = null;
  let ahead = 0;
  let behind = 0;
  if (!detachedHead && branch) {
    const upRes = await runGit(repoRoot, [
      'rev-parse',
      '--abbrev-ref',
      '--symbolic-full-name',
      '@{u}',
    ]);
    if (upRes.ok && upRes.stdout) {
      upstream = upRes.stdout.trim();
      const countRes = await runGit(repoRoot, [
        'rev-list',
        '--left-right',
        '--count',
        `${upstream}...HEAD`,
      ]);
      if (countRes.ok && countRes.stdout) {
        const parts = countRes.stdout.trim().split(/\s+/).map(Number);
        if (parts.length === 2) {
          behind = parts[0] || 0;
          ahead = parts[1] || 0;
        }
      }
    }
  }

  // Merge conflicts check
  const conflictRes = await runGit(repoRoot, ['diff', '--name-only', '--diff-filter=U']);
  const conflicts =
    conflictRes.ok && conflictRes.stdout
      ? conflictRes.stdout.split(/\r?\n/).filter(Boolean)
      : [];

  // Porcelain status
  const statusRes = await runGit(repoRoot, ['status', '--porcelain=v1', '-uall']);
  const changes = [];
  if (statusRes.ok && statusRes.stdout) {
    for (const line of statusRes.stdout.split(/\r?\n/)) {
      if (!line || line.length < 4) continue;
      const indexStatus = line[0];
      const workStatus = line[1];
      let filePath = line.slice(3).trim();
      if (filePath.includes(' -> ')) {
        filePath = filePath.split(' -> ').pop().trim();
      }
      if (filePath.startsWith('"') && filePath.endsWith('"')) {
        filePath = filePath.slice(1, -1);
      }
      changes.push({
        indexStatus,
        workStatus,
        staged: indexStatus !== ' ' && indexStatus !== '?',
        unstaged: workStatus !== ' ',
        untracked: indexStatus === '?' && workStatus === '?',
        filePath,
      });
    }
  }

  return {
    isGitRepo: true,
    repoRoot,
    detachedHead,
    branch,
    hasCommits,
    headCommit,
    headShort,
    remote: githubRemote
      ? {
          name: githubRemote.name,
          url: githubRemote.url,
          owner: githubRemote.parsed?.owner || null,
          repo: githubRemote.parsed?.repo || null,
          protocol: githubRemote.parsed?.protocol || null,
          isGitHub: Boolean(githubRemote.parsed?.isGitHub),
        }
      : null,
    upstream,
    ahead,
    behind,
    hasConflicts: conflicts.length > 0,
    conflicts,
    changes,
  };
}

export async function configureGitRemote(workspacePath, repoUrl) {
  const trimmed = typeof repoUrl === 'string' ? repoUrl.trim() : '';
  if (!trimmed) {
    return { ok: false, error: 'Repository link cannot be empty.' };
  }

  const parsed = parseGitHubRemote(trimmed);
  if (!parsed) {
    return {
      ok: false,
      error: 'Invalid repository link. Use an HTTPS or SSH Git URL (e.g. https://github.com/owner/repo.git).',
    };
  }

  let initialized = false;
  const topRes = await runGit(workspacePath, ['rev-parse', '--show-toplevel']);
  let repoRoot = topRes.ok && topRes.stdout ? topRes.stdout.trim() : null;

  if (!repoRoot) {
    let initRes = await runGit(workspacePath, ['init', '-b', 'main']);
    if (!initRes.ok) {
      initRes = await runGit(workspacePath, ['init']);
    }
    if (!initRes.ok) {
      return {
        ok: false,
        error: `Failed to initialize Git repository: ${initRes.stderr || initRes.stdout}`,
      };
    }
    initialized = true;
    repoRoot = workspacePath;
  }

  const existingOrigin = await runGit(repoRoot, ['remote', 'get-url', 'origin']);
  const remoteRes = existingOrigin.ok
    ? await runGit(repoRoot, ['remote', 'set-url', 'origin', trimmed])
    : await runGit(repoRoot, ['remote', 'add', 'origin', trimmed]);

  if (!remoteRes.ok) {
    return {
      ok: false,
      error: `Failed to update Git remote: ${remoteRes.stderr || remoteRes.stdout}`,
    };
  }

  return {
    ok: true,
    repoRoot,
    url: trimmed,
    parsed,
    initialized,
  };
}
