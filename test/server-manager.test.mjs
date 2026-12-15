import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { ConfigStore } from '../src/config.mjs';
import { Logger } from '../src/logger.mjs';
import { ServerManager } from '../src/server-manager.mjs';
import { findAvailablePort } from '../src/port-utils.mjs';

test('ServerManager starts, prevents duplicates, detects port conflicts, and stops cleanly', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repoflow-srv-data-'));
  const projDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repoflow-srv-proj-'));
  let blocker = null;

  try {
    const port = await findAvailablePort(43100);
    assert.ok(port, 'Expected an available test port');

    // Create a minimal Node.js HTTP dev server
    fs.writeFileSync(
      path.join(projDir, 'server.mjs'),
      `import http from 'node:http';
const port = Number(process.env.PORT || ${port});
const host = process.env.HOST || '127.0.0.1';
const s = http.createServer((req, res) => { res.end('ok'); });
s.listen(port, host, () => {
  console.log('Local: http://localhost:' + port);
});
`
    );
    fs.writeFileSync(
      path.join(projDir, 'package.json'),
      JSON.stringify({ name: 'test-http-app', scripts: { dev: `node server.mjs` } })
    );

    const configStore = new ConfigStore(dataDir);
    configStore.updateProject(projDir, { devCommand: `"${process.execPath}" server.mjs`, preferredPort: port });
    const logger = new Logger(dataDir);
    const manager = new ServerManager({ configStore, logger });

    // 0. Start without repo fails
    const noRepo = await manager.start(projDir, { lan: false, port });
    assert.equal(noRepo.ok, false);
    assert.equal(noRepo.repoRequired, true);

    configStore.updateProject(projDir, { repoUrl: 'https://github.com/example/test-http-app.git' });

    // 1. Start local server
    const started = await manager.start(projDir, { lan: false, port });
    assert.equal(started.ok, true);
    assert.ok(started.report.includes(`Local URL: http://localhost:${port}`));
    assert.ok(started.report.includes('Status: Running'));

    // 2. Duplicate start returns alreadyRunning without spawning another process
    const dup = await manager.start(projDir, { lan: false, port });
    assert.equal(dup.ok, true);
    assert.equal(dup.alreadyRunning, true);

    // 3. Stop cleanly
    const stopped = await manager.stop(projDir);
    assert.equal(stopped.ok, true);

    // 4. Port conflict detection
    blocker = http.createServer((_req, res) => res.end('busy'));
    await new Promise((resolve) => blocker.listen(port, '127.0.0.1', resolve));

    const conflict = await manager.start(projDir, { lan: false, port });
    assert.equal(conflict.ok, false);
    assert.equal(conflict.portConflict, true);
  } finally {
    if (blocker) {
      await new Promise((resolve) => blocker.close(resolve));
    }
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(projDir, { recursive: true, force: true });
  }
});
