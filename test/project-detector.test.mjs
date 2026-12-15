import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectProject } from '../src/project-detector.mjs';

test('detectProject identifies Vite, Next.js, custom commands, and unknown projects', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repoflow-proj-'));
  try {
    // 1. Vite + pnpm
    const viteDir = path.join(tmpDir, 'vite-app');
    fs.mkdirSync(viteDir);
    fs.writeFileSync(path.join(viteDir, 'pnpm-lock.yaml'), '');
    fs.writeFileSync(
      path.join(viteDir, 'package.json'),
      JSON.stringify({ name: 'vite-app', devDependencies: { vite: '^6.0.0' }, scripts: { dev: 'vite' } })
    );
    const vite = detectProject(viteDir);
    assert.equal(vite.detected, true);
    assert.equal(vite.framework, 'Vite');
    assert.equal(vite.packageManager, 'pnpm');
    assert.equal(vite.port, 5173);

    // 2. Next.js with custom port flag
    const nextDir = path.join(tmpDir, 'next-app');
    fs.mkdirSync(nextDir);
    fs.writeFileSync(
      path.join(nextDir, 'package.json'),
      JSON.stringify({ name: 'next-app', dependencies: { next: '15.0.0' }, scripts: { dev: 'next dev -p 4040' } })
    );
    const next = detectProject(nextDir);
    assert.equal(next.detected, true);
    assert.equal(next.framework, 'Next.js');
    assert.equal(next.port, 4040);

    // 3. Custom command override
    const custom = detectProject(nextDir, { devCommand: 'node custom.js --port 7777' });
    assert.equal(custom.detected, true);
    assert.equal(custom.customCommand, 'node custom.js --port 7777');
    assert.equal(custom.port, 7777);

    // 4. Unknown empty project
    const emptyDir = path.join(tmpDir, 'empty');
    fs.mkdirSync(emptyDir);
    const unknown = detectProject(emptyDir);
    assert.equal(unknown.detected, false);
    assert.equal(unknown.needsCustomCommand, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
