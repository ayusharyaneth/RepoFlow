import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { evaluateFilesSafety, isSensitiveFilename } from '../src/sensitive-check.mjs';

test('sensitive-check blocks .env, private keys, and secret tokens while allowing .env.example and normal code', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repoflow-sec-'));
  try {
    assert.equal(isSensitiveFilename('.env'), true);
    assert.equal(isSensitiveFilename('.env.local'), true);
    assert.equal(isSensitiveFilename('.env.example'), false);
    assert.equal(isSensitiveFilename('id_rsa'), true);

    fs.writeFileSync(path.join(tmpDir, '.env'), 'SECRET=123\n');
    fs.writeFileSync(path.join(tmpDir, 'index.js'), 'export const x = 1;\n');
    fs.writeFileSync(
      path.join(tmpDir, 'leaked.js'),
      'const tok = "ghp_1234567890abcdefghij1234567890abcd";\n'
    );
    fs.writeFileSync(path.join(tmpDir, 'logo.bin'), Buffer.from([0, 1, 2, 3, 0, 255]));

    const res = evaluateFilesSafety(tmpDir, ['.env', 'index.js', 'leaked.js', 'logo.bin']);
    assert.deepEqual(res.safeFiles, ['index.js']);
    assert.equal(res.blockedFiles.length, 3);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
