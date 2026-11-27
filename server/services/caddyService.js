import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const DOMAIN_RE =
  /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

export function validateDomain(domain) {
  const clean = String(domain || '')
    .trim()
    .toLowerCase();
  if (!DOMAIN_RE.test(clean)) {
    throw new Error('Invalid domain name (expected e.g. app.tobox-dev.de)');
  }
  return clean;
}

export function buildCaddyBlock({ domain, upstream }) {
  const cleanDomain = validateDomain(domain);
  const cleanUpstream = String(upstream || '').trim();
  if (!/^[a-zA-Z0-9._-]+:\d{1,5}$/.test(cleanUpstream)) {
    throw new Error('Invalid upstream target (expected e.g. myapp-web:80)');
  }
  return `${cleanDomain} {\n    reverse_proxy ${cleanUpstream}\n}\n`;
}

export function hasDomainBlock(content, domain) {
  const escaped = validateDomain(domain).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^\\s*(?:https?://)?${escaped}\\s*\\{`, 'im');
  return re.test(String(content || ''));
}

async function defaultCommandRunner(cmd, args) {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, {
      timeout: 30_000,
      maxBuffer: 2 * 1024 * 1024,
    });
    return { ok: true, stdout: stdout || '', stderr: stderr || '' };
  } catch (err) {
    return {
      ok: false,
      stdout: err.stdout || '',
      stderr: err.stderr || err.message || 'Command failed',
    };
  }
}

export function createCaddyService({
  caddyfilePath = '/opt/proxy/Caddyfile',
  caddyContainerName = 'caddy',
  commandRunner = defaultCommandRunner,
} = {}) {
  async function readCaddyfile() {
    try {
      const content = await fs.readFile(caddyfilePath, 'utf8');
      return { available: true, path: caddyfilePath, content, error: null };
    } catch (err) {
      return {
        available: false,
        path: caddyfilePath,
        content: '',
        error: `Cannot read ${caddyfilePath}: ${err.message}`,
      };
    }
  }

  async function validateCaddy() {
    return commandRunner('docker', [
      'exec',
      caddyContainerName,
      'caddy',
      'validate',
      '--config',
      '/etc/caddy/Caddyfile',
    ]);
  }

  async function reloadCaddy() {
    return commandRunner('docker', [
      'exec',
      caddyContainerName,
      'caddy',
      'reload',
      '--config',
      '/etc/caddy/Caddyfile',
    ]);
  }

  async function saveCaddyfile(newContent, { validate = true, reload = true } = {}) {
    if (typeof newContent !== 'string' || !newContent.trim()) {
      throw new Error('Caddyfile content cannot be empty');
    }

    let previousContent = null;
    try {
      previousContent = await fs.readFile(caddyfilePath, 'utf8');
    } catch {
      previousContent = null;
    }

    await fs.mkdir(path.dirname(caddyfilePath), { recursive: true });
    if (previousContent !== null) {
      await fs.writeFile(`${caddyfilePath}.bak`, previousContent, 'utf8');
    }
    await fs.writeFile(caddyfilePath, newContent, 'utf8');

    let validateRes = null;
    if (validate) {
      validateRes = await validateCaddy();
      if (!validateRes.ok) {
        // Automatic rollback on invalid Caddy syntax
        if (previousContent !== null) {
          await fs.writeFile(caddyfilePath, previousContent, 'utf8');
        }
        return {
          ok: false,
          rolledBack: previousContent !== null,
          validated: false,
          reloaded: false,
          stdout: validateRes.stdout,
          stderr: validateRes.stderr,
          error: 'Caddy validation failed; previous Caddyfile was restored.',
        };
      }
    }

    let reloadRes = null;
    if (reload) {
      reloadRes = await reloadCaddy();
      if (!reloadRes.ok) {
        return {
          ok: false,
          rolledBack: false,
          validated: Boolean(validateRes?.ok),
          reloaded: false,
          stdout: reloadRes.stdout,
          stderr: reloadRes.stderr,
          error: 'Caddyfile saved, but reload failed.',
        };
      }
    }

    return {
      ok: true,
      rolledBack: false,
      validated: Boolean(validateRes?.ok),
      reloaded: Boolean(reloadRes?.ok),
      stdout: [validateRes?.stdout, reloadRes?.stdout].filter(Boolean).join('\n'),
      stderr: [validateRes?.stderr, reloadRes?.stderr].filter(Boolean).join('\n'),
    };
  }

  async function appendDomainBlock({ domain, upstream, reload = true }) {
    const cleanDomain = validateDomain(domain);
    const block = buildCaddyBlock({ domain: cleanDomain, upstream });
    const current = await readCaddyfile();
    if (!current.available) {
      return { ok: false, error: current.error, rolledBack: false };
    }
    if (hasDomainBlock(current.content, cleanDomain)) {
      return {
        ok: false,
        error: `Domain "${cleanDomain}" already exists in Caddyfile`,
        rolledBack: false,
      };
    }

    const separator = current.content.endsWith('\n\n')
      ? ''
      : current.content.endsWith('\n')
        ? '\n'
        : '\n\n';
    const updated = `${current.content}${separator}${block}`;
    return saveCaddyfile(updated, { validate: true, reload });
  }

  return {
    readCaddyfile,
    saveCaddyfile,
    validateCaddy,
    reloadCaddy,
    appendDomainBlock,
  };
}
