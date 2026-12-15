import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ConfigStore } from '../src/config.mjs';
import { Logger } from '../src/logger.mjs';
import { SyncEngine } from '../src/sync-engine.mjs';
import { configureGitRemote, inspectGitRepo, runGit } from '../src/git-detector.mjs';

async function setupGitRepoWithBareRemote(tmpRoot) {
  const bareDir = path.join(tmpRoot, 'remote.git');
  const workDir = path.join(tmpRoot, 'work');
  const peerDir = path.join(tmpRoot, 'peer');

  fs.mkdirSync(bareDir);
  fs.mkdirSync(workDir);
  await runGit(bareDir, ['init', '--bare']);

  await runGit(workDir, ['init', '-b', 'main']);
  await runGit(workDir, ['config', 'user.name', 'RepoFlow Test']);
  await runGit(workDir, ['config', 'user.email', 'repoflow@example.com']);
  await runGit(workDir, ['remote', 'add', 'origin', bareDir]);

  fs.writeFileSync(path.join(workDir, 'README.md'), '# Test Repo\n');
  fs.writeFileSync(path.join(workDir, '.gitignore'), 'ignored.log\n');
  await runGit(workDir, ['add', '.']);
  await runGit(workDir, ['commit', '-m', 'init']);
  await runGit(workDir, ['push', '-u', 'origin', 'main']);

  return { bareDir, workDir, peerDir };
}

test('SyncEngine handles clean repo, add/modify/delete, secrets, ignored files, and remote-ahead failure', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'repoflow-git-'));
  const dataDir = path.join(tmpRoot, 'data');

  try {
    const { bareDir, workDir, peerDir } = await setupGitRepoWithBareRemote(tmpRoot);
    const configStore = new ConfigStore(dataDir);
    const logger = new Logger(dataDir);
    const engine = new SyncEngine({ configStore, logger });

    // 1. Clean repo -> noChanges
    const clean = await engine.sync(workDir);
    assert.equal(clean.ok, true);
    assert.equal(clean.noChanges, true);

    // 2. Ignored file -> still noChanges
    fs.writeFileSync(path.join(workDir, 'ignored.log'), 'noise\n');
    const ignoredRes = await engine.sync(workDir);
    assert.equal(ignoredRes.ok, true);
    assert.equal(ignoredRes.noChanges, true);

    // 3. Secret-only file -> blocked safely
    fs.writeFileSync(path.join(workDir, '.env'), 'API_SECRET=supersecret\n');
    const secBlocked = await engine.sync(workDir);
    assert.equal(secBlocked.ok, false);
    assert.ok(secBlocked.report.includes('⚠️ GitHub Sync Failed'));
    fs.unlinkSync(path.join(workDir, '.env'));

    // 4. Real modify + add -> exact 🚀 Synced to GitHub report
    fs.writeFileSync(path.join(workDir, 'README.md'), '# Test Repo\nUpdated line\n');
    fs.writeFileSync(path.join(workDir, 'app.js'), 'console.log("hi");\n');
    const synced = await engine.sync(workDir);
    assert.equal(synced.ok, true);
    assert.ok(synced.report.includes('🚀 Synced to GitHub'));
    assert.ok(synced.report.includes('🟢 Added: `app.js`'));
    assert.ok(synced.report.includes('🟡 Modified: `README.md`'));
    assert.ok(synced.report.includes('🔴 Deleted: `(none)`'));
    assert.ok(synced.report.includes('⏱️ Status: Up to date with `origin/main`'));

    // 5. Remote branch advanced by peer -> stops safely
    const cloneRes = await runGit(tmpRoot, ['clone', '-b', 'main', bareDir, peerDir]);
    assert.equal(cloneRes.ok, true);
    await runGit(peerDir, ['config', 'user.name', 'Peer']);
    await runGit(peerDir, ['config', 'user.email', 'peer@example.com']);
    fs.writeFileSync(path.join(peerDir, 'peer.txt'), 'from peer\n');
    await runGit(peerDir, ['add', 'peer.txt']);
    await runGit(peerDir, ['commit', '-m', 'peer commit']);
    const peerPush = await runGit(peerDir, ['push', 'origin', 'main']);
    assert.equal(peerPush.ok, true);

    fs.writeFileSync(path.join(workDir, 'app.js'), 'console.log("local edit");\n');
    const behindRes = await engine.sync(workDir);
    assert.equal(behindRes.ok, false);
    assert.equal(behindRes.remoteAdvanced, true);
    assert.ok(behindRes.report.includes('Remote branch contains commits not present locally.'));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('SyncEngine requires repo link and configureGitRemote updates origin', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'repoflow-repo-req-'));
  const dataDir = path.join(tmpRoot, 'data');
  const projDir = path.join(tmpRoot, 'proj');
  fs.mkdirSync(projDir);

  try {
    const configStore = new ConfigStore(dataDir);
    const logger = new Logger(dataDir);
    const engine = new SyncEngine({ configStore, logger });

    const missing = await engine.sync(projDir);
    assert.equal(missing.ok, false);
    assert.equal(missing.repoRequired, true);

    const bad = await configureGitRemote(projDir, 'not-a-url');
    assert.equal(bad.ok, false);

    const set1 = await configureGitRemote(projDir, 'https://github.com/example/first-repo.git');
    assert.equal(set1.ok, true);
    assert.equal(set1.initialized, true);

    const set2 = await configureGitRemote(projDir, 'https://github.com/example/second-repo.git');
    assert.equal(set2.ok, true);
    const info = await inspectGitRepo(projDir);
    assert.equal(info.isGitRepo, true);
    assert.equal(info.remote?.url, 'https://github.com/example/second-repo.git');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
