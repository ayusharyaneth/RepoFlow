import fs from 'node:fs';
import path from 'node:path';

const FRAMEWORK_RULES = [
  {
    name: 'Next.js',
    deps: ['next'],
    configs: ['next.config.js', 'next.config.mjs', 'next.config.ts'],
    defaultPort: 3000,
    lanStrategy: 'flag_H',
  },
  {
    name: 'Astro',
    deps: ['astro'],
    configs: ['astro.config.mjs', 'astro.config.ts', 'astro.config.js'],
    defaultPort: 4321,
    lanStrategy: 'flag_host',
  },
  {
    name: 'SvelteKit',
    deps: ['@sveltejs/kit'],
    configs: ['svelte.config.js', 'svelte.config.ts'],
    defaultPort: 5173,
    lanStrategy: 'flag_host',
  },
  {
    name: 'Svelte',
    deps: ['svelte'],
    configs: ['svelte.config.js'],
    defaultPort: 5173,
    lanStrategy: 'flag_host',
  },
  {
    name: 'Nuxt',
    deps: ['nuxt'],
    configs: ['nuxt.config.ts', 'nuxt.config.js'],
    defaultPort: 3000,
    lanStrategy: 'flag_host',
  },
  {
    name: 'Angular',
    deps: ['@angular/core', '@angular/cli'],
    configs: ['angular.json'],
    defaultPort: 4200,
    lanStrategy: 'flag_host',
  },
  {
    name: 'Vite',
    deps: ['vite'],
    configs: ['vite.config.ts', 'vite.config.js', 'vite.config.mjs', 'vite.config.mts'],
    defaultPort: 5173,
    lanStrategy: 'flag_host',
  },
  {
    name: 'Vue',
    deps: ['vue', '@vue/cli-service'],
    configs: ['vue.config.js'],
    defaultPort: 8080,
    lanStrategy: 'flag_host',
  },
  {
    name: 'React (CRA)',
    deps: ['react-scripts'],
    configs: [],
    defaultPort: 3000,
    lanStrategy: 'env_host',
  },
  {
    name: 'React',
    deps: ['react'],
    configs: [],
    defaultPort: 3000,
    lanStrategy: 'env_host',
  },
];

export function detectPackageManager(workspacePath) {
  if (fs.existsSync(path.join(workspacePath, 'pnpm-lock.yaml'))) return 'pnpm';
  if (fs.existsSync(path.join(workspacePath, 'yarn.lock'))) return 'yarn';
  if (
    fs.existsSync(path.join(workspacePath, 'bun.lockb')) ||
    fs.existsSync(path.join(workspacePath, 'bun.lock'))
  ) {
    return 'bun';
  }
  return 'npm';
}

export function extractPortFromScript(scriptText) {
  if (!scriptText) return null;
  const patterns = [
    /(?:--port|-p)\s*[=\s]?\s*(\d{2,5})/i,
    /\bPORT\s*=\s*(\d{2,5})/i,
    /:(\d{4,5})\b/,
  ];
  for (const re of patterns) {
    const m = scriptText.match(re);
    if (m) {
      const port = Number(m[1]);
      if (port >= 1 && port <= 65535) return port;
    }
  }
  return null;
}

export function buildRunCommand(packageManager, scriptName, extraArgs = []) {
  const args = [];
  if (packageManager === 'npm') {
    args.push('run', scriptName);
    if (extraArgs.length > 0) args.push('--', ...extraArgs);
    return { bin: process.platform === 'win32' ? 'npm.cmd' : 'npm', args };
  }
  if (packageManager === 'pnpm') {
    args.push('run', scriptName, ...extraArgs);
    return { bin: process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm', args };
  }
  if (packageManager === 'yarn') {
    args.push(scriptName, ...extraArgs);
    return { bin: process.platform === 'win32' ? 'yarn.cmd' : 'yarn', args };
  }
  if (packageManager === 'bun') {
    args.push('run', scriptName, ...extraArgs);
    return { bin: 'bun', args };
  }
  return { bin: process.platform === 'win32' ? 'npm.cmd' : 'npm', args: ['run', scriptName] };
}

export function buildLanOptions(frameworkInfo, scriptText, host = '0.0.0.0') {
  const strategy = frameworkInfo?.lanStrategy || 'env_host';
  const extraArgs = [];
  const env = {};

  if (strategy === 'flag_H') {
    if (!/\s-H\s|\s--hostname\s/.test(scriptText || '')) {
      extraArgs.push('-H', host);
    }
  } else if (strategy === 'flag_host') {
    if (!/--host\b/.test(scriptText || '')) {
      extraArgs.push('--host', host);
    }
  } else {
    env.HOST = host;
  }

  return { extraArgs, env };
}

/**
 * Inspects a workspace directory to detect project type, framework,
 * package manager, dev script, and expected port.
 */
export function detectProject(workspacePath, projectConfig = {}) {
  const resolved = path.resolve(workspacePath);
  const projectName = path.basename(resolved);
  const pkgPath = path.join(resolved, 'package.json');

  if (projectConfig.devCommand) {
    const port = projectConfig.preferredPort || extractPortFromScript(projectConfig.devCommand) || 3000;
    return {
      detected: true,
      needsCustomCommand: false,
      projectName,
      workspacePath: resolved,
      framework: projectConfig.frameworkOverride || 'Custom',
      packageManager: detectPackageManager(resolved),
      scriptName: null,
      scriptText: projectConfig.devCommand,
      customCommand: projectConfig.devCommand,
      port,
      lanStrategy: 'env_host',
    };
  }

  if (fs.existsSync(pkgPath)) {
    let pkg;
    try {
      pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    } catch (err) {
      return {
        detected: false,
        needsCustomCommand: true,
        projectName,
        workspacePath: resolved,
        reason: `Failed to parse package.json: ${err.message}`,
      };
    }

    const allDeps = {
      ...(pkg.dependencies || {}),
      ...(pkg.devDependencies || {}),
    };
    const scripts = pkg.scripts || {};
    const packageManager = detectPackageManager(resolved);

    let matchedRule = null;
    if (projectConfig.frameworkOverride) {
      matchedRule =
        FRAMEWORK_RULES.find(
          (r) => r.name.toLowerCase() === projectConfig.frameworkOverride.toLowerCase()
        ) || { name: projectConfig.frameworkOverride, defaultPort: 3000, lanStrategy: 'env_host' };
    } else {
      for (const rule of FRAMEWORK_RULES) {
        const hasDep = rule.deps.some((d) => Object.prototype.hasOwnProperty.call(allDeps, d));
        const hasCfg = rule.configs.some((c) => fs.existsSync(path.join(resolved, c)));
        if (hasDep || hasCfg) {
          matchedRule = rule;
          break;
        }
      }
    }

    // Select script in priority order
    const candidateScripts = ['dev', 'start', 'serve', 'preview'];
    let scriptName = candidateScripts.find((s) => typeof scripts[s] === 'string' && scripts[s].trim());

    // Fallback to main entry for pure Node.js apps if no script
    if (!scriptName && pkg.main && fs.existsSync(path.join(resolved, pkg.main))) {
      return {
        detected: true,
        needsCustomCommand: false,
        projectName: pkg.name || projectName,
        workspacePath: resolved,
        framework: matchedRule ? matchedRule.name : 'Node.js',
        packageManager,
        scriptName: null,
        scriptText: `node ${pkg.main}`,
        customCommand: `node ${pkg.main}`,
        port: projectConfig.preferredPort || 3000,
        lanStrategy: 'env_host',
      };
    }

    if (!scriptName) {
      return {
        detected: false,
        needsCustomCommand: true,
        projectName: pkg.name || projectName,
        workspacePath: resolved,
        framework: matchedRule ? matchedRule.name : 'Node.js',
        packageManager,
        reason: 'No dev, start, or serve script found in package.json. Please specify a custom development command.',
      };
    }

    const scriptText = scripts[scriptName];
    const port =
      projectConfig.preferredPort ||
      extractPortFromScript(scriptText) ||
      (matchedRule ? matchedRule.defaultPort : 3000);

    // Refine framework if script explicitly invokes vite/next/astro/etc.
    let framework = matchedRule ? matchedRule.name : 'Node.js';
    let lanStrategy = matchedRule ? matchedRule.lanStrategy : 'env_host';
    if (!matchedRule) {
      if (/\bvite\b/i.test(scriptText)) {
        framework = 'Vite';
        lanStrategy = 'flag_host';
      } else if (/\bnext\b/i.test(scriptText)) {
        framework = 'Next.js';
        lanStrategy = 'flag_H';
      } else if (/\bastro\b/i.test(scriptText)) {
        framework = 'Astro';
        lanStrategy = 'flag_host';
      }
    }

    return {
      detected: true,
      needsCustomCommand: false,
      projectName: pkg.name || projectName,
      workspacePath: resolved,
      framework,
      packageManager,
      scriptName,
      scriptText,
      customCommand: null,
      port,
      lanStrategy,
    };
  }

  // Python / Django / Flask / FastAPI fallback check
  if (fs.existsSync(path.join(resolved, 'manage.py'))) {
    return {
      detected: true,
      needsCustomCommand: false,
      projectName,
      workspacePath: resolved,
      framework: 'Django',
      packageManager: 'python',
      scriptName: null,
      scriptText: 'python manage.py runserver',
      customCommand: 'python manage.py runserver',
      port: projectConfig.preferredPort || 8000,
      lanStrategy: 'env_host',
    };
  }

  return {
    detected: false,
    needsCustomCommand: true,
    projectName,
    workspacePath: resolved,
    reason: 'Could not detect a supported project configuration (no package.json or known framework manifest).',
  };
}
