import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createAlertService } from '../server/services/alertService.js';

test('alertService fires RAM/Disk alerts, respects cooldown, and sends recovery', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sm-alerts-'));
  const sent = [];

  try {
    const alerts = createAlertService({
      dataDir: tmpDir,
      defaults: {
        enabled: true,
        ramThreshold: 85,
        diskThreshold: 85,
        cooldownMinutes: 30,
        notifyOnCrash: true,
        notifyOnRecovery: true,
      },
      sendFn: async (payload) => {
        sent.push(payload);
      },
    });

    const t0 = 1_700_000_000_000;
    // Spike RAM above threshold -> should alert once
    await alerts.evaluate({ ram: { percent: 90 }, disk: { percent: 50 } }, [], t0);
    assert.equal(sent.length, 1);
    assert.match(sent[0].title, /High RAM Usage/);

    // 5 minutes later, still high -> suppressed by 30m cooldown
    await alerts.evaluate({ ram: { percent: 91 }, disk: { percent: 50 } }, [], t0 + 5 * 60_000);
    assert.equal(sent.length, 1);

    // 31 minutes later, still high -> re-notifies after cooldown
    await alerts.evaluate({ ram: { percent: 92 }, disk: { percent: 50 } }, [], t0 + 31 * 60_000);
    assert.equal(sent.length, 2);

    // Drops below hysteresis (85 - 3 = 82) -> sends recovery
    await alerts.evaluate({ ram: { percent: 70 }, disk: { percent: 50 } }, [], t0 + 35 * 60_000);
    assert.equal(sent.length, 3);
    assert.match(sent[2].title, /RAM Recovered/);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('alertService alerts on unexpected container stop but ignores intentional stops', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sm-alerts-crash-'));
  const sent = [];
  const intentional = new Set(['planned-app']);

  try {
    const alerts = createAlertService({
      dataDir: tmpDir,
      defaults: { enabled: true, notifyOnCrash: true, notifyOnRecovery: true },
      isIntentionalStopFn: (name) => intentional.has(name),
      sendFn: async (payload) => {
        sent.push(payload);
      },
    });

    const okMetrics = { ram: { percent: 40 }, disk: { percent: 40 } };
    const t0 = 1_700_000_000_000;

    // Baseline: both containers running
    await alerts.evaluate(
      okMetrics,
      [
        { name: 'planned-app', state: 'running', status: 'Up 1h' },
        { name: 'crash-app', state: 'running', status: 'Up 1h' },
      ],
      t0
    );
    assert.equal(sent.length, 0);

    // Both stop: only crash-app should trigger alert
    await alerts.evaluate(
      okMetrics,
      [
        { name: 'planned-app', state: 'exited', status: 'Exited (0)' },
        { name: 'crash-app', state: 'exited', status: 'Exited (137)' },
      ],
      t0 + 60_000
    );
    assert.equal(sent.length, 1);
    assert.match(sent[0].title, /Container Down: crash-app/);

    // crash-app comes back -> recovery alert
    await alerts.evaluate(
      okMetrics,
      [
        { name: 'planned-app', state: 'exited', status: 'Exited (0)' },
        { name: 'crash-app', state: 'running', status: 'Up 10s' },
      ],
      t0 + 120_000
    );
    assert.equal(sent.length, 2);
    assert.match(sent[1].title, /Container Recovered: crash-app/);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
