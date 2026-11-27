import { Router } from 'express';

export function createOverviewRouter({ getHostMetrics, dockerService, stacksService, alertService }) {
  const router = Router();

  router.get('/', async (_req, res, next) => {
    try {
      const [host, docker, stacks] = await Promise.all([
        getHostMetrics(),
        dockerService.listContainers({ includeStats: false }),
        stacksService.listStacks(),
      ]);

      const running = docker.containers.filter((c) => c.state === 'running').length;
      const stopped = docker.containers.length - running;
      const alertState = alertService.getState();

      res.json({
        host,
        summary: {
          dockerAvailable: docker.available,
          dockerError: docker.error,
          containersTotal: docker.containers.length,
          containersRunning: running,
          containersStopped: stopped,
          stacksTotal: stacks.stacks.length,
          stacksAvailable: stacks.available,
          alertsEnabled: alertState.settings.enabled,
          activeAlertsCount: alertState.activeAlerts.length,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
