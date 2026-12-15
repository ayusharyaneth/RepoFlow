import fs from 'node:fs';
import path from 'node:path';

const SENSITIVE_FILENAME_PATTERNS = [
  /^\.env(?:\..+)?$/i,
  /\.pem$/i,
  /\.key$/i,
  /\.p12$/i,
  /\.pfx$/i,
  /^id_rsa(?:\.pub)?$/i,
  /^id_ed25519(?:\.pub)?$/i,
  /^\.npmrc$/i,
  /^\.pypirc$/i,
  /credentials.*\.json$/i,
  /service[-_]?account.*\.json$/i,
  /\.secret$/i,
  /secrets?\.(?:json|ya?ml|toml)$/i,
];

const SAFE_ENV_TEMPLATE_PATTERNS = [
  /^\.env\.example$/i,
  /^\.env\.sample$/i,
  /^\.env\.template$/i,
];

const SECRET_CONTENT_PATTERNS = [
  { name: 'GitHub Token', regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/ },
  { name: 'GitHub Fine-Grained PAT', regex: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/ },
  { name: 'AWS Access Key', regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'Private Key Block', regex: /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/ },
  { name: 'Google API Key', regex: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: 'Slack Token', regex: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/ },
];

export const DEFAULT_MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB

export function isSensitiveFilename(filePath) {
  const base = path.basename(filePath);
  if (SAFE_ENV_TEMPLATE_PATTERNS.some((re) => re.test(base))) {
    return false;
  }
  return SENSITIVE_FILENAME_PATTERNS.some((re) => re.test(base));
}

export function isBinaryBuffer(buf) {
  const len = Math.min(buf.length, 8192);
  for (let i = 0; i < len; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

export function scanTextForSecrets(text) {
  const findings = [];
  for (const rule of SECRET_CONTENT_PATTERNS) {
    if (rule.regex.test(text)) {
      findings.push(rule.name);
    }
  }
  return findings;
}

/**
 * Evaluates candidate files for safety before staging/committing.
 * Returns { safeFiles, blockedFiles }.
 */
export function evaluateFilesSafety(repoRoot, filePaths, options = {}) {
  const maxBytes = options.maxFileBytes || DEFAULT_MAX_FILE_BYTES;
  const excludedPatterns = options.excludedPatterns || [];
  const safeFiles = [];
  const blockedFiles = [];

  for (const relPath of filePaths) {
    if (isSensitiveFilename(relPath)) {
      blockedFiles.push({ filePath: relPath, reason: 'Sensitive filename (.env, key, certificate, or credentials).' });
      continue;
    }

    if (excludedPatterns.some((pat) => relPath.includes(pat))) {
      blockedFiles.push({ filePath: relPath, reason: 'Matches project excludedPatterns.' });
      continue;
    }

    const fullPath = path.join(repoRoot, relPath);
    if (!fs.existsSync(fullPath)) {
      // Deleted file — safe to include if not sensitive filename
      safeFiles.push(relPath);
      continue;
    }

    let stat;
    try {
      stat = fs.statSync(fullPath);
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;

    if (stat.size > maxBytes) {
      blockedFiles.push({
        filePath: relPath,
        reason: `File exceeds size safety limit (${(stat.size / (1024 * 1024)).toFixed(2)} MB > ${(maxBytes / (1024 * 1024)).toFixed(2)} MB).`,
      });
      continue;
    }

    try {
      const fd = fs.openSync(fullPath, 'r');
      const sampleLen = Math.min(stat.size, 65536);
      const buf = Buffer.alloc(sampleLen);
      fs.readSync(fd, buf, 0, sampleLen, 0);
      fs.closeSync(fd);

      if (isBinaryBuffer(buf)) {
        blockedFiles.push({
          filePath: relPath,
          reason: 'Binary file detected; requires explicit user approval before committing.',
        });
        continue;
      }

      const text = buf.toString('utf8');
      const secretHits = scanTextForSecrets(text);
      if (secretHits.length > 0) {
        blockedFiles.push({
          filePath: relPath,
          reason: `Potential secret detected (${secretHits.join(', ')}).`,
        });
        continue;
      }
    } catch {
      // If unreadable, skip safely
      blockedFiles.push({ filePath: relPath, reason: 'Could not read file for safety inspection.' });
      continue;
    }

    safeFiles.push(relPath);
  }

  return { safeFiles, blockedFiles };
}
