import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const COMPOSE_FILENAMES = [
  'docker-compose.yml',
  'docker-compose.prod.yml',
  'compose.yml',
  'compose.yaml',
];

const STACK_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function validateStackName(name) {
  if (typeof name !== 'string' || !STACK_NAME_RE.test(name) || name.includes('..')) {
    throw new Error(
      'Invalid stack name. Use 1-64 characters: letters, numbers, dots, underscores, or hyphens.'
    );
  }
  return name;
}

export function resolveSafePath(root, ...segments) {
  const resolvedRoot = path.resolve(root);
  const target = path.resolve(resolvedRoot, ...segments);
  const rel = path.relative(resolvedRoot, target);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('Path escapes allowed stacks root');
  }
  return target;
}

export async function findComposeFile(stackDir) {
  for (const filename of COMPOSE_FILENAMES) {
    try {
      await fs.access(path.join(stackDir, filename));
      return filename;
    } catch {
      // continue
    }
  }
  return null;
}

export function generateComposeYaml({
  stackName,
  serviceName = 'web',
  image,
  port,
  isPublic = true,
  hasEnv = false,
  volumeTarget = '',
}) {
  validateStackName(stackName);
  const cleanImage = String(image || '').trim();
  if (!cleanImage) throw new Error('Docker image is required');

  const cleanService = /^[a-zA-Z0-9_-]+$/.test(serviceName) ? serviceName : 'web';
  const parsedPort = port ? Number(port) : null;
  if (parsedPort !== null && (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535)) {
    throw new Error('Port must be an integer between 1 and 65535');
  }

  const lines = [
    'services:',
    `  ${cleanService}:`,
    `    image: ${cleanImage}`,
    '    restart: unless-stopped',
  ];

  if (parsedPort) {
    lines.push('    expose:', `      - "${parsedPort}"`);
  }

  if (hasEnv) {
    lines.push('    env_file:', '      - .env');
  }

  if (volumeTarget && String(volumeTarget).trim()) {
    const cleanTarget = String(volumeTarget).trim();
    if (!cleanTarget.startsWith('/')) {
      throw new Error('Volume target path must start with / (e.g. /data)');
    }
    lines.push('    volumes:', `      - ./data:${cleanTarget}`);
  }

  if (isPublic) {
    lines.push(
      '    networks:',
      '      default:',
      '      proxy:',
      '        aliases:',
      `          - ${stackName}-${cleanService}`,
      '',
      'networks:',
      '  default:',
      '  proxy:',
      '    external: true'
    );
  } else {
    lines.push('    networks:', '      - default', '', 'networks:', '  default:');
  }

  return `${lines.join('\n')}\n`;
}

export function generateEnvContent(envEntries = []) {
  if (!Array.isArray(envEntries)) return '';
  const lines = [];
  for (const item of envEntries) {
    const key = String(item?.key || '').trim();
    if (!key) continue;
    if (!ENV_KEY_RE.test(key)) {
      throw new Error(`Invalid environment variable key: ${key}`);
    }
    const value = String(item?.value ?? '');
    lines.push(`${key}=${value}`);
  }
  return lines.length > 0 ? `${lines.join('\n')}\n` : '';
}

async function defaultCommandRunner(cmd, args, options) {
  const started = Date.now();
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, {
      timeout: 180_000,
      maxBuffer: 4 * 1024 * 1024,
      ...options,
    });
    return {
      ok: true,
      exitCode: 0,
      stdout: stdout || '',
      stderr: stderr || '',
      durationMs: Date.now() - started,
    };
  } catch (err) {
    return {
      ok: false,
      exitCode: typeof err.code === 'number' ? err.code : 1,
      stdout: err.stdout || '',
      stderr: err.stderr || err.message || 'Command failed',
      durationMs: Date.now() - started,
    };
  }
}

export function createStacksService({
  stacksRoot = '/opt',
  dockerService = null,
  commandRunner = defaultCommandRunner,
} = {}) {
  async function listStacks() {
    let entries;
    try {
      entries = await fs.readdir(stacksRoot, { withFileTypes: true });
    } catch (err) {
      return {
        available: false,
        stacksRoot,
        stacks: [],
        error: `Cannot read ${stacksRoot}: ${err.message}`,
      };
    }

    const dockerState = dockerService
      ? await dockerService.listContainers({ includeStats: false })
      : { available: false, containers: [] };

    const stacks = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (!STACK_NAME_RE.test(entry.name)) continue;

      const stackDir = resolveSafePath(stacksRoot, entry.name);
      const composeFile = await findComposeFile(stackDir);
      if (!composeFile) continue;

      let hasEnv = false;
      try {
        await fs.access(path.join(stackDir, '.env'));
        hasEnv = true;
      } catch {
        hasEnv = false;
      }

      const matchedContainers = dockerState.containers.filter(
        (c) =>
          c.composeWorkingDir === stackDir ||
          c.composeWorkingDir === `/opt/${entry.name}` ||
          c.composeProject === entry.name
      );

      const runningCount = matchedContainers.filter((c) => c.state === 'running').length;

      stacks.push({
        name: entry.name,
        path: stackDir,
        composeFile,
        hasEnv,
        containerCount: matchedContainers.length,
        runningCount,
        containers: matchedContainers.map((c) => ({
          id: c.id,
          name: c.name,
          state: c.state,
          status: c.status,
          image: c.image,
        })),
      });
    }

    stacks.sort((a, b) => a.name.localeCompare(b.name));
    return { available: true, stacksRoot, stacks, error: null };
  }

  async function getStackFiles(stackName) {
    validateStackName(stackName);
    const stackDir = resolveSafePath(stacksRoot, stackName);
    const composeFile = await findComposeFile(stackDir);
    if (!composeFile) {
      throw new Error(`No Compose file found in stack "${stackName}"`);
    }

    const composeContent = await fs.readFile(path.join(stackDir, composeFile), 'utf8');
    let envContent = '';
    let hasEnv = false;
    try {
      envContent = await fs.readFile(path.join(stackDir, '.env'), 'utf8');
      hasEnv = true;
    } catch {
      hasEnv = false;
    }

    return {
      name: stackName,
      path: stackDir,
      composeFile,
      composeContent,
      envContent,
      hasEnv,
    };
  }

  async function saveStackFiles(stackName, { composeContent, envContent }) {
    validateStackName(stackName);
    const stackDir = resolveSafePath(stacksRoot, stackName);
    const composeFile = await findComposeFile(stackDir);
    if (!composeFile) {
      throw new Error(`No Compose file found in stack "${stackName}"`);
    }

    if (typeof composeContent === 'string') {
      if (!composeContent.trim()) {
        throw new Error('Compose file content cannot be empty');
      }
      await fs.writeFile(path.join(stackDir, composeFile), composeContent, 'utf8');
    }

    if (typeof envContent === 'string') {
      const envPath = path.join(stackDir, '.env');
      if (envContent.length > 0) {
        await fs.writeFile(envPath, envContent, 'utf8');
      } else {
        // Keep existing empty file only if it already exists
        try {
          await fs.access(envPath);
          await fs.writeFile(envPath, '', 'utf8');
        } catch {
          // nothing to write
        }
      }
    }

    return getStackFiles(stackName);
  }

  async function runComposeAction(stackName, action) {
    validateStackName(stackName);
    const stackDir = resolveSafePath(stacksRoot, stackName);
    const composeFile = await findComposeFile(stackDir);
    if (!composeFile) {
      throw new Error(`No Compose file found in stack "${stackName}"`);
    }

    const allowed = new Set(['pull', 'up', 'down', 'update']);
    if (!allowed.has(action)) {
      throw new Error(`Unsupported compose action: ${action}`);
    }

    if (dockerService && (action === 'down' || action === 'update' || action === 'up')) {
      await dockerService.markStackContainersIntentional(stackName);
    }

    const baseArgs = ['compose', '-f', composeFile];

    if (action === 'update') {
      const pullRes = await commandRunner('docker', [...baseArgs, 'pull'], { cwd: stackDir });
      if (!pullRes.ok) {
        return {
          ok: false,
          action,
          stackName,
          stdout: pullRes.stdout,
          stderr: `[pull failed]\n${pullRes.stderr}`,
          exitCode: pullRes.exitCode,
          durationMs: pullRes.durationMs,
        };
      }
      const upRes = await commandRunner('docker', [...baseArgs, 'up', '-d'], { cwd: stackDir });
      return {
        ok: upRes.ok,
        action,
        stackName,
        stdout: [pullRes.stdout, upRes.stdout].filter(Boolean).join('\n'),
        stderr: [pullRes.stderr, upRes.stderr].filter(Boolean).join('\n'),
        exitCode: upRes.exitCode,
        durationMs: pullRes.durationMs + upRes.durationMs,
      };
    }

    const actionArgs =
      action === 'up' ? ['up', '-d'] : action === 'down' ? ['down'] : ['pull'];
    const res = await commandRunner('docker', [...baseArgs, ...actionArgs], { cwd: stackDir });
    return { ...res, action, stackName };
  }

  async function createNewService(payload, caddyService) {
    const stackName = validateStackName(payload.stackName);
    const stackDir = resolveSafePath(stacksRoot, stackName);

    // Ensure stack folder doesn't already exist
    try {
      await fs.access(stackDir);
      throw new Error(`Stack "${stackName}" already exists at ${stackDir}`);
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }

    const envContent =
      typeof payload.envContent === 'string'
        ? payload.envContent
        : generateEnvContent(payload.envVars);
    const hasEnv = envContent.trim().length > 0;

    const composeContent =
      typeof payload.composeContent === 'string' && payload.composeContent.trim()
        ? payload.composeContent
        : generateComposeYaml({
            stackName,
            serviceName: payload.serviceName || 'web',
            image: payload.image,
            port: payload.port,
            isPublic: Boolean(payload.isPublic),
            hasEnv,
            volumeTarget: payload.volumeTarget || '',
          });

    await fs.mkdir(stackDir, { recursive: true });
    await fs.writeFile(path.join(stackDir, 'docker-compose.yml'), composeContent, 'utf8');
    if (hasEnv) {
      await fs.writeFile(path.join(stackDir, '.env'), envContent, 'utf8');
    }
    if (payload.volumeTarget && String(payload.volumeTarget).trim()) {
      await fs.mkdir(path.join(stackDir, 'data'), { recursive: true });
    }

    let caddyResult = null;
    if (payload.isPublic && payload.domain && caddyService) {
      const serviceName = payload.serviceName || 'web';
      const upstream = `${stackName}-${serviceName}:${Number(payload.port || 80)}`;
      caddyResult = await caddyService.appendDomainBlock({
        domain: payload.domain,
        upstream,
      });
    }

    let composeResult = null;
    if (payload.deployNow !== false) {
      composeResult = await runComposeAction(stackName, 'up');
    }

    return {
      ok: (!caddyResult || caddyResult.ok) && (!composeResult || composeResult.ok),
      stackName,
      stackDir,
      caddyResult,
      composeResult,
    };
  }

  return {
    listStacks,
    getStackFiles,
    saveStackFiles,
    runComposeAction,
    createNewService,
  };
}
