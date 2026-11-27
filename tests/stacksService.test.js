import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  validateStackName,
  resolveSafePath,
  generateComposeYaml,
  generateEnvContent,
  createStacksService,
} from '../server/services/stacksService.js';

test('validateStackName allows safe names and rejects traversal', () => {
  assert.equal(validateStackName('my-app_01.prod'), 'my-app_01.prod');
  assert.throws(() => validateStackName('../etc'));
  assert.throws(() => validateStackName('foo/bar'));
  assert.throws(() => validateStackName('..'));
  assert.throws(() => validateStackName(''));
});

test('resolveSafePath prevents escaping stacks root', () => {
  const root = path.resolve(os.tmpdir(), 'stacks-root-test');
  const valid = resolveSafePath(root, 'shopping-list', 'docker-compose.yml');
  assert.ok(valid.startsWith(root));
  assert.throws(() => resolveSafePath(root, '..', 'etc', 'passwd'));
});

test('generateComposeYaml builds public proxy stack without host port bindings', () => {
  const yaml = generateComposeYaml({
    stackName: 'demo-app',
    serviceName: 'web',
    image: 'ghcr.io/tobox-xd/demo-app:latest',
    port: 3000,
    isPublic: true,
    hasEnv: true,
    volumeTarget: '/app/data',
  });

  assert.match(yaml, /image: ghcr\.io\/tobox-xd\/demo-app:latest/);
  assert.match(yaml, /expose:\n\s+- "3000"/);
  assert.doesNotMatch(yaml, /ports:/);
  assert.match(yaml, /demo-app-web/);
  assert.match(yaml, /proxy:\n\s+external: true/);
  assert.match(yaml, /\.\/data:\/app\/data/);
  assert.match(yaml, /env_file:\n\s+- \.env/);
});

test('generateEnvContent validates keys and formats entries', () => {
  const content = generateEnvContent([
    { key: 'APP_ENV', value: 'production' },
    { key: 'PORT', value: '8080' },
  ]);
  assert.equal(content, 'APP_ENV=production\nPORT=8080\n');
  assert.throws(() => generateEnvContent([{ key: 'BAD-KEY', value: '1' }]));
});

test('stacksService discovers stacks, reads/saves files, and creates new service', async () => {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'sm-stacks-'));
  try {
    const existingDir = path.join(tmpRoot, 'shopping-list');
    await fs.mkdir(existingDir, { recursive: true });
    await fs.writeFile(
      path.join(existingDir, 'docker-compose.prod.yml'),
      'services:\n  app:\n    image: nginx:alpine\n',
      'utf8'
    );

    const commandsRun = [];
    const stacksService = createStacksService({
      stacksRoot: tmpRoot,
      commandRunner: async (cmd, args, opts) => {
        commandsRun.push({ cmd, args, cwd: opts.cwd });
        return { ok: true, exitCode: 0, stdout: 'done', stderr: '', durationMs: 12 };
      },
    });

    const list = await stacksService.listStacks();
    assert.equal(list.available, true);
    assert.equal(list.stacks.length, 1);
    assert.equal(list.stacks[0].name, 'shopping-list');
    assert.equal(list.stacks[0].composeFile, 'docker-compose.prod.yml');

    const caddyCalls = [];
    const mockCaddy = {
      appendDomainBlock: async (arg) => {
        caddyCalls.push(arg);
        return { ok: true, validated: true, reloaded: true };
      },
    };

    const created = await stacksService.createNewService(
      {
        stackName: 'new-tool',
        serviceName: 'web',
        image: 'ghcr.io/tobox-xd/new-tool:latest',
        port: 8080,
        isPublic: true,
        domain: 'tool.tobox-dev.de',
        envContent: 'FOO=bar\n',
      },
      mockCaddy
    );

    assert.equal(created.ok, true);
    assert.equal(caddyCalls.length, 1);
    assert.equal(caddyCalls[0].domain, 'tool.tobox-dev.de');
    assert.equal(caddyCalls[0].upstream, 'new-tool-web:8080');
    assert.equal(commandsRun.length, 1);
    assert.deepEqual(commandsRun[0].args, ['compose', '-f', 'docker-compose.yml', 'up', '-d']);

    const files = await stacksService.getStackFiles('new-tool');
    assert.equal(files.hasEnv, true);
    assert.equal(files.envContent, 'FOO=bar\n');
    assert.match(files.composeContent, /new-tool-web/);
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
});
