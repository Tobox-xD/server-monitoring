import fs from 'node:fs/promises';
import path from 'node:path';

const MAX_HISTORY = 50;

export function createAlertService({
  dataDir = path.resolve('data'),
  notifierUrl = 'http://telegram-notifier:8080/notify',
  notifierApiKey = '',
  defaults = {},
  getMetricsFn = null,
  getContainersFn = null,
  isIntentionalStopFn = () => false,
  sendFn = null,
} = {}) {
  const configFilePath = path.join(dataDir, 'alerts-config.json');

  let settings = {
    enabled: true,
    ramThreshold: 85,
    diskThreshold: 85,
    checkIntervalSeconds: 60,
    cooldownMinutes: 30,
    notifyOnCrash: true,
    notifyOnRecovery: true,
    ignoredContainers: [],
    ...defaults,
  };

  const activeAlerts = new Map(); // key -> { startedAt, message }
  const lastNotifiedAt = new Map(); // key -> timestamp
  const knownRunning = new Set(); // container names previously observed running
  const history = [];
  let timer = null;
  let lastCheckAt = null;

  function recordEvent(event) {
    history.unshift({
      timestamp: new Date().toISOString(),
      ...event,
    });
    if (history.length > MAX_HISTORY) {
      history.length = MAX_HISTORY;
    }
  }

  async function defaultSendTelegram({ title, message, priority = 'high' }) {
    const headers = { 'Content-Type': 'application/json' };
    if (notifierApiKey) {
      headers['X-Api-Key'] = notifierApiKey;
    }

    const res = await fetch(notifierUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        service: 'server',
        title,
        message,
        priority,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Notifier responded ${res.status}: ${text}`);
    }
    return res.json().catch(() => ({ status: 'ok' }));
  }

  const dispatch = sendFn || defaultSendTelegram;

  async function loadConfig() {
    try {
      const raw = await fs.readFile(configFilePath, 'utf8');
      const parsed = JSON.parse(raw);
      settings = sanitizeSettings({ ...settings, ...parsed });
    } catch {
      // Use defaults if file does not exist yet
    }
    return getState();
  }

  function sanitizeSettings(input) {
    return {
      enabled: Boolean(input.enabled),
      ramThreshold: Math.max(50, Math.min(99, Number(input.ramThreshold) || 85)),
      diskThreshold: Math.max(50, Math.min(99, Number(input.diskThreshold) || 85)),
      checkIntervalSeconds: Math.max(15, Math.min(3600, Number(input.checkIntervalSeconds) || 60)),
      cooldownMinutes: Math.max(1, Math.min(1440, Number(input.cooldownMinutes) || 30)),
      notifyOnCrash: Boolean(input.notifyOnCrash),
      notifyOnRecovery: Boolean(input.notifyOnRecovery),
      ignoredContainers: Array.isArray(input.ignoredContainers)
        ? input.ignoredContainers.map((s) => String(s).trim()).filter(Boolean)
        : String(input.ignoredContainers || '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
    };
  }

  async function updateConfig(next) {
    settings = sanitizeSettings({ ...settings, ...next });
    await fs.mkdir(dataDir, { recursive: true });
    await fs.writeFile(configFilePath, JSON.stringify(settings, null, 2), 'utf8');
    if (timer) {
      stop();
      start();
    }
    return getState();
  }

  async function triggerAlert(key, { title, message, priority = 'high' }, now) {
    const cooldownMs = settings.cooldownMinutes * 60 * 1000;
    const prevNotified = lastNotifiedAt.get(key) || 0;
    const isNew = !activeAlerts.has(key);

    activeAlerts.set(key, { startedAt: activeAlerts.get(key)?.startedAt || now, title, message });

    if (!isNew && now - prevNotified < cooldownMs) {
      return false;
    }

    lastNotifiedAt.set(key, now);
    try {
      await dispatch({ title, message, priority });
      recordEvent({ type: 'alert', key, title, message, delivered: true });
      return true;
    } catch (err) {
      recordEvent({ type: 'alert', key, title, message, delivered: false, error: err.message });
      return false;
    }
  }

  async function resolveAlert(key, { title, message }, now) {
    if (!activeAlerts.has(key)) return false;
    activeAlerts.delete(key);

    if (!settings.notifyOnRecovery) {
      recordEvent({ type: 'recovery', key, title, message, delivered: false });
      return false;
    }

    lastNotifiedAt.delete(key);
    try {
      await dispatch({ title, message, priority: 'normal' });
      recordEvent({ type: 'recovery', key, title, message, delivered: true });
      return true;
    } catch (err) {
      recordEvent({ type: 'recovery', key, title, message, delivered: false, error: err.message });
      return false;
    }
  }

  async function evaluate(metrics, containers = [], now = Date.now()) {
    lastCheckAt = new Date(now).toISOString();
    const sent = [];

    if (!settings.enabled) {
      return { checked: false, sent };
    }

    // 1. RAM threshold check (with 3% hysteresis for recovery)
    const ramPct = metrics?.ram?.percent ?? 0;
    if (ramPct >= settings.ramThreshold) {
      const ok = await triggerAlert(
        'ram',
        {
          title: `High RAM Usage (${ramPct}%)`,
          message: `VPS RAM usage reached <b>${ramPct}%</b> (threshold: ${settings.ramThreshold}%).`,
          priority: ramPct >= 95 ? 'urgent' : 'high',
        },
        now
      );
      if (ok) sent.push('ram');
    } else if (ramPct <= settings.ramThreshold - 3 && activeAlerts.has('ram')) {
      const ok = await resolveAlert(
        'ram',
        {
          title: `RAM Recovered (${ramPct}%)`,
          message: `VPS RAM usage is back to normal at <b>${ramPct}%</b>.`,
        },
        now
      );
      if (ok) sent.push('ram:recovered');
    }

    // 2. Disk threshold check (with 2% hysteresis for recovery)
    const diskPct = metrics?.disk?.percent ?? 0;
    if (diskPct >= settings.diskThreshold) {
      const ok = await triggerAlert(
        'disk',
        {
          title: `High Disk Usage (${diskPct}%)`,
          message: `VPS Disk usage reached <b>${diskPct}%</b> (threshold: ${settings.diskThreshold}%).`,
          priority: diskPct >= 95 ? 'urgent' : 'high',
        },
        now
      );
      if (ok) sent.push('disk');
    } else if (diskPct <= settings.diskThreshold - 2 && activeAlerts.has('disk')) {
      const ok = await resolveAlert(
        'disk',
        {
          title: `Disk Recovered (${diskPct}%)`,
          message: `VPS Disk usage is back to normal at <b>${diskPct}%</b>.`,
        },
        now
      );
      if (ok) sent.push('disk:recovered');
    }

    // 3. Container crash / unexpected stop detection
    if (settings.notifyOnCrash && Array.isArray(containers)) {
      const ignored = new Set(settings.ignoredContainers);
      for (const c of containers) {
        if (!c?.name || ignored.has(c.name)) continue;
        const alertKey = `container:${c.name}`;

        if (c.state === 'running') {
          knownRunning.add(c.name);
          if (activeAlerts.has(alertKey)) {
            const ok = await resolveAlert(
              alertKey,
              {
                title: `Container Recovered: ${c.name}`,
                message: `Container <code>${c.name}</code> is running again (${c.status || 'Up'}).`,
              },
              now
            );
            if (ok) sent.push(`${alertKey}:recovered`);
          }
        } else if (
          (c.state === 'exited' || c.state === 'dead' || c.state === 'restarting') &&
          knownRunning.has(c.name)
        ) {
          if (isIntentionalStopFn(c.name, now)) {
            // User intentionally stopped it via dashboard; clear from watched running set
            knownRunning.delete(c.name);
            continue;
          }
          const ok = await triggerAlert(
            alertKey,
            {
              title: `Container Down: ${c.name}`,
              message: `Container <code>${c.name}</code> changed state to <b>${c.state}</b> (${c.status || 'stopped'}).`,
              priority: 'high',
            },
            now
          );
          if (ok) sent.push(alertKey);
        }
      }
    }

    return { checked: true, sent };
  }

  async function runCheckNow() {
    if (!getMetricsFn || !getContainersFn) return;
    try {
      const [metrics, dockerResult] = await Promise.all([
        getMetricsFn(),
        getContainersFn(),
      ]);
      await evaluate(metrics, dockerResult?.available ? dockerResult.containers : []);
    } catch (err) {
      recordEvent({ type: 'error', key: 'monitor', title: 'Monitor check failed', message: err.message, delivered: false });
    }
  }

  async function sendTestAlert() {
    const payload = {
      title: 'Test Alert',
      message: 'Server Monitoring is connected to Telegram Notifier and alerts are working.',
      priority: 'normal',
    };
    await dispatch(payload);
    recordEvent({ type: 'test', key: 'test', ...payload, delivered: true });
    return { ok: true };
  }

  function start() {
    if (timer) return;
    // Initial check after short delay to populate knownRunning baseline
    setTimeout(() => {
      runCheckNow();
    }, 3000);
    timer = setInterval(() => {
      runCheckNow();
    }, settings.checkIntervalSeconds * 1000);
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  function getState() {
    return {
      settings: { ...settings },
      notifierUrl,
      apiKeyConfigured: Boolean(notifierApiKey),
      lastCheckAt,
      activeAlerts: Array.from(activeAlerts.entries()).map(([key, info]) => ({
        key,
        ...info,
      })),
      watchedRunningCount: knownRunning.size,
      history: [...history],
    };
  }

  return {
    loadConfig,
    updateConfig,
    evaluate,
    runCheckNow,
    sendTestAlert,
    start,
    stop,
    getState,
  };
}
