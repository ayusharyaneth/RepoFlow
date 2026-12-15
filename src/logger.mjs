import fs from 'node:fs';
import path from 'node:path';

export class Logger {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.logFile = dataDir ? path.join(dataDir, 'repoflow.log') : null;
    if (this.dataDir) {
      fs.mkdirSync(this.dataDir, { recursive: true });
    }
  }

  _write(level, message, meta) {
    const entry = {
      ts: new Date().toISOString(),
      level,
      message,
      ...(meta !== undefined ? { meta } : {}),
    };
    const line = JSON.stringify(entry);
    if (this.logFile) {
      try {
        fs.appendFileSync(this.logFile, line + '\n', 'utf8');
      } catch {
        // Ignore logging write errors so we never crash the MCP server
      }
    }
    // Never write to stdout in an MCP stdio server; stderr is safe for diagnostics
    process.stderr.write(`[repoflow:${level}] ${message}\n`);
  }

  info(message, meta) {
    this._write('info', message, meta);
  }

  warn(message, meta) {
    this._write('warn', message, meta);
  }

  error(message, meta) {
    this._write('error', message, meta);
  }
}
