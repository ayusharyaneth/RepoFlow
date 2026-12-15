import path from 'node:path';
import { configureGitRemote, inspectGitRepo, runGit } from './git-detector.mjs';
import { evaluateFilesSafety } from './sensitive-check.mjs';

export function formatSyncSuccessReport({
  repoName,
  branch,
  shortHash,
  added,
  modified,
  deleted,
  insertions,
  deletions,
  remoteName,
}) {
  const totalFiles = added.length + modified.length + deleted.length;
  const fmtList = (arr) => (arr.length > 0 ? arr.map((f) => `\`${f}\``).join(', ') : '`(none)`');

  return [
    '🚀 Synced to GitHub',
    '',
    `Repo: \`${repoName}\``,
    '',
    `Branch: \`${branch}\` · Commit: \`${shortHash}\``,
    '',
    `Files Updated (\`${totalFiles}\`)`,
    '',
    `🟢 Added: ${fmtList(added)}`,
    '',
    `🟡 Modified: ${fmtList(modified)}`,
    '',
    `🔴 Deleted: ${fmtList(deleted)}`,
    '',
    `📊 Diff: \`+${insertions}\` / \`-${deletions}\` lines`,
    '',
    `⏱️ Status: Up to date with \`${remoteName}/${branch}\``,
  ].join('\n');
}

export function formatSyncFailureReport({ repoName, branch, reason, actionRequired }) {
  return [
    '⚠️ GitHub Sync Failed',
    '',
    `Repo: \`${repoName || '(unknown)'}\``,
    `Branch: \`${branch || '(none)'}\``,
    '',
    `Reason: ${reason}`,
    '',
    'Status: Synchronization paused.',
    '',
    `Action Required: ${actionRequired}`,
  ].join('\n');
}

export function generateCommitMessage(files, prefix = '') {
  const cleanPrefix = prefix ? `${prefix.trim()} ` : '';
  if (files.length === 1) {
    return `${cleanPrefix}chore(sync): update ${path.basename(files[0])}`;
  }
  const topDirs = [...new Set(files.map((f) => path.dirname(f).split(/[\\/]/)[0] || '.'))];
  const scope = topDirs.length === 1 && topDirs[0] !== '.' ? topDirs[0] : 'workspace';
  return `${cleanPrefix}chore(sync): update ${files.length} files in ${scope}`;
}

export class SyncEngine {
  constructor({ configStore, logger }) {
    this.configStore = configStore;
    this.logger = logger;
    this.inProgress = new Set();
  }

  /**
   * Synchronizes eligible changes in `workspacePath` to GitHub.
   * @param {string} workspacePath
   * @param {object} options
   * @param {string[]|null} options.onlyPaths - If provided (e.g. from change monitor), only consider these repo-relative paths.
   * @param {boolean} options.dryRun - If true (e.g. approval preview), inspect & return preview without committing/pushing.
   * @param {boolean} options.allowMissingUpstream - If true, set upstream with `git push -u`.
   * @param {boolean} options.forceIncludeBinary - Not used for auto-sync; only if user explicitly approves.
   * @param {string} options.commitMessage - Optional custom commit message.
   */
  async sync(workspacePath, options = {}) {
    const resolved = path.resolve(workspacePath);
    if (this.inProgress.has(resolved)) {
      return { ok: false, busy: true, message: 'A synchronization is already in progress for this workspace.' };
    }

    this.inProgress.add(resolved);
    try {
      return await this._runSync(resolved, options);
    } finally {
      this.inProgress.delete(resolved);
    }
  }

  async _runSync(workspacePath, options) {
    const effective = this.configStore.getEffectiveConfig(workspacePath);
    let repoInfo = await inspectGitRepo(workspacePath);
    const configuredRepo = effective.project.repoUrl?.trim();

    if (!configuredRepo && (!repoInfo.isGitRepo || !repoInfo.remote?.url)) {
      return {
        ok: false,
        repoRequired: true,
        report: formatSyncFailureReport({
          repoName: path.basename(workspacePath),
          branch: repoInfo.branch || '(none)',
          reason: 'No repository link is configured for this workspace.',
          actionRequired: 'Enter a GitHub repository link in RepoFlow (/devsetup) before synchronizing.',
        }),
      };
    }

    if (configuredRepo && (!repoInfo.isGitRepo || repoInfo.remote?.url !== configuredRepo)) {
      const remoteUpdate = await configureGitRemote(workspacePath, configuredRepo);
      if (!remoteUpdate.ok) {
        return {
          ok: false,
          report: formatSyncFailureReport({
            repoName: path.basename(workspacePath),
            branch: repoInfo.branch || '(none)',
            reason: remoteUpdate.error,
            actionRequired: 'Provide a valid GitHub repository link in RepoFlow (/devsetup).',
          }),
        };
      }
      repoInfo = await inspectGitRepo(workspacePath);
    }

    if (!repoInfo.isGitRepo) {
      return {
        ok: false,
        report: formatSyncFailureReport({
          repoName: path.basename(workspacePath),
          branch: '(none)',
          reason: repoInfo.reason,
          actionRequired: 'Initialize a Git repository (`git init`) and connect a GitHub remote.',
        }),
      };
    }

    const repoName = repoInfo.remote?.repo || path.basename(repoInfo.repoRoot);
    const branch = repoInfo.branch || '(detached)';

    if (repoInfo.detachedHead) {
      return {
        ok: false,
        report: formatSyncFailureReport({
          repoName,
          branch: 'HEAD (detached)',
          reason: 'Repository is in a detached HEAD state.',
          actionRequired: 'Check out a named branch (`git checkout <branch>`) before synchronizing.',
        }),
      };
    }

    if (repoInfo.hasConflicts) {
      return {
        ok: false,
        report: formatSyncFailureReport({
          repoName,
          branch,
          reason: `Unresolved merge conflicts detected in: ${repoInfo.conflicts.join(', ')}.`,
          actionRequired: 'Resolve all merge conflicts and complete the merge before retrying.',
        }),
      };
    }

    if (!repoInfo.remote) {
      return {
        ok: false,
        noRemote: true,
        report: formatSyncFailureReport({
          repoName,
          branch,
          reason: 'No Git remote is configured for this repository.',
          actionRequired: 'Add a GitHub remote (`git remote add origin https://github.com/<owner>/<repo>.git`) and retry.',
        }),
      };
    }

    // Check for pre-existing unrelated staged changes
    const preStaged = repoInfo.changes.filter((c) => c.staged).map((c) => c.filePath);
    if (preStaged.length > 0 && options.onlyPaths) {
      const onlySet = new Set(options.onlyPaths.map((p) => p.replace(/\\/g, '/')));
      const unrelatedStaged = preStaged.filter((p) => !onlySet.has(p.replace(/\\/g, '/')));
      if (unrelatedStaged.length > 0) {
        return {
          ok: false,
          needsApproval: true,
          unrelatedStaged,
          report: formatSyncFailureReport({
            repoName,
            branch,
            reason: `Pre-existing staged changes detected (${unrelatedStaged.join(', ')}) that were not part of this save batch.`,
            actionRequired: 'Review staged changes with `git status` and run `/devsync` manually if you want to include them.',
          }),
        };
      }
    }

    // Determine candidate files
    let candidatePaths = repoInfo.changes.map((c) => c.filePath);
    if (options.onlyPaths && options.onlyPaths.length > 0) {
      const onlySet = new Set(options.onlyPaths.map((p) => p.replace(/\\/g, '/')));
      candidatePaths = candidatePaths.filter((p) => onlySet.has(p.replace(/\\/g, '/')));
    }

    if (candidatePaths.length === 0) {
      return {
        ok: true,
        noChanges: true,
        repoName,
        branch,
        message: 'Working tree has no eligible changes to synchronize.',
      };
    }

    // Safety evaluation (sensitive files, .env, keys, large files, binaries, secrets)
    const { safeFiles, blockedFiles } = evaluateFilesSafety(repoInfo.repoRoot, candidatePaths, {
      excludedPatterns: effective.project.excludedPatterns || [],
    });

    if (blockedFiles.length > 0 && safeFiles.length === 0) {
      return {
        ok: false,
        blockedFiles,
        report: formatSyncFailureReport({
          repoName,
          branch,
          reason: `All modified files were blocked by safety checks: ${blockedFiles
            .map((b) => `${b.filePath} (${b.reason})`)
            .join('; ')}`,
          actionRequired: 'Remove secrets/sensitive files or add them to `.gitignore` before synchronizing.',
        }),
      };
    }

    // Fetch remote state non-destructively to verify upstream hasn't diverged
    if (repoInfo.upstream) {
      const fetchRes = await runGit(repoInfo.repoRoot, ['fetch', repoInfo.remote.name]);
      if (!fetchRes.ok) {
        return {
          ok: false,
          authOrNetworkError: true,
          report: formatSyncFailureReport({
            repoName,
            branch,
            reason: `Failed to contact remote \`${repoInfo.remote.name}\`: ${fetchRes.stderr || 'Authentication or network error.'}`,
            actionRequired: 'Verify your Git credentials (Git Credential Manager / SSH agent) and network connection, then retry.',
          }),
        };
      }

      const postFetch = await inspectGitRepo(workspacePath);
      if (postFetch.behind > 0) {
        return {
          ok: false,
          remoteAdvanced: true,
          report: formatSyncFailureReport({
            repoName,
            branch,
            reason: 'Remote branch contains commits not present locally.',
            actionRequired: 'Resolve the remote changes before retrying.',
          }),
        };
      }
    }

    const commitMessage =
      options.commitMessage ||
      generateCommitMessage(safeFiles, effective.project.commitMessagePrefix || '');

    if (options.dryRun) {
      return {
        ok: true,
        dryRun: true,
        approvalRequired: true,
        repoName,
        branch,
        remote: repoInfo.remote.name,
        upstream: repoInfo.upstream,
        files: safeFiles,
        blockedFiles,
        commitMessage,
      };
    }

    // Stage only the safe files
    const addRes = await runGit(repoInfo.repoRoot, ['add', '--', ...safeFiles]);
    if (!addRes.ok) {
      return {
        ok: false,
        report: formatSyncFailureReport({
          repoName,
          branch,
          reason: `Failed to stage files: ${addRes.stderr}`,
          actionRequired: 'Check repository permissions and git status before retrying.',
        }),
      };
    }

    // Check if there is actually anything staged (prevents empty/duplicate commits)
    const diffCached = await runGit(repoInfo.repoRoot, ['diff', '--cached', '--name-only']);
    if (!diffCached.ok || !diffCached.stdout.trim()) {
      return {
        ok: true,
        noChanges: true,
        repoName,
        branch,
        message: 'No net diff after staging; skipping duplicate commit.',
      };
    }

    // Commit
    const commitRes = await runGit(repoInfo.repoRoot, ['commit', '-m', commitMessage]);
    if (!commitRes.ok) {
      return {
        ok: false,
        report: formatSyncFailureReport({
          repoName,
          branch,
          reason: `Git commit failed: ${commitRes.stderr || commitRes.stdout}`,
          actionRequired: 'Verify git user.name / user.email and commit hooks, then retry.',
        }),
      };
    }

    // Push (never force-push)
    const pushArgs = repoInfo.upstream
      ? ['push', repoInfo.remote.name, branch]
      : ['push', '-u', repoInfo.remote.name, branch];

    const pushRes = await runGit(repoInfo.repoRoot, pushArgs);
    if (!pushRes.ok) {
      return {
        ok: false,
        pushFailed: true,
        report: formatSyncFailureReport({
          repoName,
          branch,
          reason: `Git push failed: ${pushRes.stderr || pushRes.stdout}`,
          actionRequired: 'Check remote permissions, authentication, or upstream changes before retrying.',
        }),
      };
    }

    // Gather actual commit metadata from git
    const fullHashRes = await runGit(repoInfo.repoRoot, ['rev-parse', 'HEAD']);
    const fullHash = fullHashRes.stdout.trim();
    const shortHash = fullHash.slice(0, 7);

    const nameStatusRes = await runGit(repoInfo.repoRoot, [
      'diff-tree',
      '--no-commit-id',
      '--name-status',
      '-r',
      fullHash,
    ]);
    const added = [];
    const modified = [];
    const deleted = [];

    if (nameStatusRes.ok && nameStatusRes.stdout) {
      for (const line of nameStatusRes.stdout.split(/\r?\n/)) {
        if (!line.trim()) continue;
        const [status, ...rest] = line.split('\t');
        const file = rest.join('\t');
        if (status.startsWith('A')) added.push(file);
        else if (status.startsWith('D')) deleted.push(file);
        else modified.push(file);
      }
    }

    const numstatRes = await runGit(repoInfo.repoRoot, ['show', '--numstat', '--format=', fullHash]);
    let insertions = 0;
    let deletions = 0;
    if (numstatRes.ok && numstatRes.stdout) {
      for (const line of numstatRes.stdout.split(/\r?\n/)) {
        const parts = line.split('\t');
        if (parts.length >= 2) {
          const ins = Number(parts[0]);
          const del = Number(parts[1]);
          if (!Number.isNaN(ins)) insertions += ins;
          if (!Number.isNaN(del)) deletions += del;
        }
      }
    }

    const report = formatSyncSuccessReport({
      repoName,
      branch,
      shortHash,
      added,
      modified,
      deleted,
      insertions,
      deletions,
      remoteName: repoInfo.remote.name,
    });

    this.logger.info('Synced to GitHub', { repoName, branch, fullHash, files: safeFiles.length });

    return {
      ok: true,
      repoName,
      branch,
      fullHash,
      shortHash,
      added,
      modified,
      deleted,
      insertions,
      deletions,
      blockedFiles,
      report,
    };
  }
}
