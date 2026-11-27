import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { config } from './config.js';
import { getHostMetrics as readHostMetrics } from './services/hostMetrics.js';
import { createDockerService } from './services/dockerService.js';
import { createStacksService } from './services/stacksService.js';
import { createCaddyService } from './services/caddyService.js';
import { createAlertService } from './services/alertService.js';
import { createOverviewRouter } from './routes/overview.js';
import { createContainersRouter } from './routes/containers.js';
import { createStacksRouter } from './routes/stacks.js';
import { createCaddyRouter } from './routes/caddy.js';
import { createAlertsRouter } from './routes/alerts.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientDistDir = path.resolve(__dirname, '..', 'client', 'dist');

export async function createApp() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  const getHostMetrics = () =>
    readHostMetrics({
      hostProcPath: config.hostProcPath,
      hostRootfsPath: config.hostRootfsPath,
    });

  const dockerService = createDockerService({
    socketPath: config.dockerSocketPath,
    selfContainerName: config.selfContainerName,
  });

  const stacksService = createStacksService({
    stacksRoot: config.stacksRoot,
    dockerService,
  });

  const caddyService = createCaddyService({
    caddyfilePath: config.caddyfilePath,
    caddyContainerName: config.caddyContainerName,
  });

  const alertService = createAlertService({
    dataDir: config.dataDir,
    notifierUrl: config.notifierUrl,
    notifierApiKey: config.notifierApiKey,
    defaults: config.alertDefaults,
    getMetricsFn: getHostMetrics,
    getContainersFn: () => dockerService.listContainers({ includeStats: false }),
    isIntentionalStopFn: (name, now) => dockerService.isIntentionalStop(name, now),
  });

  await alertService.loadConfig();

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  app.use('/api/overview', createOverviewRouter({ getHostMetrics, dockerService, stacksService, alertService }));
  app.use('/api/containers', createContainersRouter({ dockerService, stacksService }));
  app.use('/api/stacks', createStacksRouter({ stacksService, caddyService }));
  app.use('/api/caddy', createCaddyRouter({ caddyService }));
  app.use('/api/alerts', createAlertsRouter({ alertService }));

  // Serve built Vue 3 SPA when available
  if (fs.existsSync(clientDistDir)) {
    app.use(express.static(clientDistDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      res.sendFile(path.join(clientDistDir, 'index.html'));
    });
  }

  app.use((err, _req, res, _next) => {
    console.error('[api error]', err);
    res.status(err.status || 500).json({
      ok: false,
      error: err.message || 'Internal server error',
    });
  });

  return { app, alertService };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { app, alertService } = await createApp();
  const server = app.listen(config.port, config.host, () => {
    console.log(`server-monitoring listening on http://${config.host}:${config.port}`);
    alertService.start();
  });

  const shutdown = () => {
    alertService.stop();
    server.close(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
