import 'dotenv/config';
import path from 'node:path';

const stacksRoot = process.env.STACKS_ROOT || '/opt';
const caddyStackName = process.env.CADDY_STACK_NAME || 'proxy';

export const config = {
  port: Number(process.env.PORT || 3000),
  host: process.env.HOST || '0.0.0.0',
  stacksRoot,
  caddyStackName,
  caddyContainerName: process.env.CADDY_CONTAINER_NAME || 'caddy',
  caddyfilePath:
    process.env.CADDYFILE_PATH || path.join(stacksRoot, caddyStackName, 'Caddyfile'),
  hostProcPath: process.env.HOST_PROC_PATH || '/host/proc',
  hostRootfsPath: process.env.HOST_ROOTFS_PATH || '/host/rootfs',
  dockerSocketPath: process.env.DOCKER_SOCKET_PATH || '/var/run/docker.sock',
  dataDir: process.env.DATA_DIR || path.resolve('data'),
  selfContainerName: process.env.SELF_CONTAINER_NAME || 'server-monitoring',
  notifierUrl: process.env.NOTIFIER_URL || 'http://telegram-notifier:8080/notify',
  notifierApiKey: process.env.NOTIFIER_API_KEY || '',
  alertDefaults: {
    enabled: process.env.ALERTS_ENABLED !== 'false',
    ramThreshold: Number(process.env.ALERT_RAM_THRESHOLD || 85),
    diskThreshold: Number(process.env.ALERT_DISK_THRESHOLD || 85),
    checkIntervalSeconds: Math.max(15, Number(process.env.ALERT_CHECK_INTERVAL || 60)),
    cooldownMinutes: Math.max(1, Number(process.env.ALERT_COOLDOWN_MINUTES || 30)),
    notifyOnCrash: process.env.ALERT_ON_CRASH !== 'false',
    notifyOnRecovery: process.env.ALERT_ON_RECOVERY !== 'false',
    ignoredContainers: (process.env.ALERT_IGNORED_CONTAINERS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  },
};
