import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ConfigStore } from '../src/config.mjs';

test('ConfigStore persists global onboarding, project settings, and supports reset', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repoflow-cfg-'));
  try {
    const store = new ConfigStore(tmpDir);
    const initial = store.getGlobal();
    assert.equal(initial.onboardingCompleted, false);

    store.updateGlobal({
      onboardingCompleted: true,
      syncMode: 'automatic',
      capabilities: { localServer: true, lanTesting: false, githubSync: true },
    });

    const ws = path.join(tmpDir, 'my-app');
    store.updateProject(ws, { devCommand: 'pnpm dev', preferredPort: 4100 });

    // Re-instantiate to verify disk persistence across restarts
    const store2 = new ConfigStore(tmpDir);
    const g2 = store2.getGlobal();
    assert.equal(g2.onboardingCompleted, true);
    assert.equal(g2.syncMode, 'automatic');
    assert.equal(g2.capabilities.lanTesting, false);

    const eff = store2.getEffectiveConfig(ws);
    assert.equal(eff.project.devCommand, 'pnpm dev');
    assert.equal(eff.project.preferredPort, 4100);
    assert.equal(eff.syncMode, 'automatic');

    store2.reset('all', ws);
    assert.equal(store2.getGlobal().onboardingCompleted, false);
    assert.equal(store2.getProject(ws).devCommand, null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
