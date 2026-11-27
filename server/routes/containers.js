import { Router } from 'express';

export function createContainersRouter({ dockerService, stacksService }) {
  const router = Router();

  router.get('/', async (req, res, next) => {
    try {
      const includeStats = req.query.stats !== 'false';
      const result = await dockerService.listContainers({ includeStats });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/logs', async (req, res, next) => {
    try {
      const tail = Number(req.query.tail || 200);
      const logs = await dockerService.getContainerLogs(req.params.id, tail);
      res.json({ id: req.params.id, tail, logs });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/start', async (req, res, next) => {
    try {
      res.json(await dockerService.runContainerAction(req.params.id, 'start'));
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/stop', async (req, res, next) => {
    try {
      res.json(await dockerService.runContainerAction(req.params.id, 'stop'));
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/restart', async (req, res, next) => {
    try {
      res.json(await dockerService.runContainerAction(req.params.id, 'restart'));
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/update', async (req, res, next) => {
    try {
      const { available, containers, error } = await dockerService.listContainers({
        includeStats: false,
      });
      if (!available) {
        return res.status(503).json({ ok: false, error: error || 'Docker unavailable' });
      }

      const target = containers.find(
        (c) => c.id === req.params.id || c.fullId === req.params.id || c.name === req.params.id
      );
      if (!target) {
        return res.status(404).json({ ok: false, error: 'Container not found' });
      }

      const { stacks } = await stacksService.listStacks();
      const matchedStack = stacks.find(
        (s) =>
          s.path === target.composeWorkingDir ||
          `/opt/${s.name}` === target.composeWorkingDir ||
          s.name === target.composeProject
      );

      if (!matchedStack) {
        return res.status(400).json({
          ok: false,
          error: `Container "${target.name}" is not linked to a Compose stack under /opt. Update it from the Stacks tab or CLI.`,
        });
      }

      const result = await stacksService.runComposeAction(matchedStack.name, 'update');
      res.status(result.ok ? 200 : 500).json({
        ...result,
        containerName: target.name,
        selfUpdate: target.isSelf,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
