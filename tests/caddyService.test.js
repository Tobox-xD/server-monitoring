import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  validateDomain,
  buildCaddyBlock,
  hasDomainBlock,
  createCaddyService,
} from '../server/services/caddyService.js';

test('validateDomain and buildCaddyBlock format clean Caddy blocks', () => {
  assert.equal(validateDomain('App.Tobox-Dev.de'), 'app.tobox-dev.de');
  assert.throws(() => validateDomain('not a domain'));
  assert.throws(() => validateDomain('localhost'));

  const block = buildCaddyBlock({ domain: 'app.tobox-dev.de', upstream: 'app-web:3000' });
  assert.equal(block, 'app.tobox-dev.de {\n    reverse_proxy app-web:3000\n}\n');
  assert.equal(hasDomainBlock(block, 'app.tobox-dev.de'), true);
  assert.equal(hasDomainBlock(block, 'other.tobox-dev.de'), false);
});

test('caddyService rolls back Caddyfile automatically when validation fails', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sm-caddy-'));
  const caddyfilePath = path.join(tmpDir, 'Caddyfile');
  const original = 'beerpong.tobox-dev.de {\n    reverse_proxy beerpong-live-web:80\n}\n';
  await fs.writeFile(caddyfilePath, original, 'utf8');

  try {
    const caddyService = createCaddyService({
      caddyfilePath,
      commandRunner: async (_cmd, args) => {
        if (args.includes('validate')) {
          return { ok: false, stdout: '', stderr: 'syntax error on line 2' };
        }
        return { ok: true, stdout: '', stderr: '' };
      },
    });

    const result = await caddyService.saveCaddyfile('broken {{{ syntax', {
      validate: true,
      reload: true,
    });

    assert.equal(result.ok, false);
    assert.equal(result.rolledBack, true);

    const onDisk = await fs.readFile(caddyfilePath, 'utf8');
    assert.equal(onDisk, original);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('caddyService prevents duplicate domains and reloads on valid append', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sm-caddy-ok-'));
  const caddyfilePath = path.join(tmpDir, 'Caddyfile');
  const original = 'beerpong.tobox-dev.de {\n    reverse_proxy beerpong-live-web:80\n}\n';
  await fs.writeFile(caddyfilePath, original, 'utf8');

  try {
    const ran = [];
    const caddyService = createCaddyService({
      caddyfilePath,
      commandRunner: async (_cmd, args) => {
        ran.push(args);
        return { ok: true, stdout: 'ok', stderr: '' };
      },
    });

    const dup = await caddyService.appendDomainBlock({
      domain: 'beerpong.tobox-dev.de',
      upstream: 'beerpong-live-web:80',
    });
    assert.equal(dup.ok, false);
    assert.match(dup.error, /already exists/i);

    const added = await caddyService.appendDomainBlock({
      domain: 'notes.tobox-dev.de',
      upstream: 'notes-web:3000',
    });
    assert.equal(added.ok, true);
    assert.equal(added.validated, true);
    assert.equal(added.reloaded, true);
    assert.equal(ran.length, 2);

    const updated = await fs.readFile(caddyfilePath, 'utf8');
    assert.match(updated, /notes\.tobox-dev\.de/);
    assert.match(updated, /reverse_proxy notes-web:3000/);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
