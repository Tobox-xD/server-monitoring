import { Router } from 'express';

export function createStacksRouter({ stacksService, caddyService }) {
  const router = Router();

  router.get('/', async (_req, res, next) => {
    try {
      res.json(await stacksService.listStacks());
    } catch (err) {
      next(err);
    }
  });

  router.post('/new', async (req, res, next) => {
    try {
      const result = await stacksService.createNewService(req.body || {}, caddyService);
      res.status(result.ok ? 201 : 500).json(result);
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  router.get('/:name/files', async (req, res, next) => {
    try {
      res.json(await stacksService.getStackFiles(req.params.name));
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.put('/:name/files', async (req, res) => {
    try {
      const saved = await stacksService.saveStackFiles(req.params.name, req.body || {});
      res.json({ ok: true, ...saved });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  for (const action of ['pull', 'up', 'down', 'update']) {
    router.post(`/:name/${action}`, async (req, res) => {
      try {
        const result = await stacksService.runComposeAction(req.params.name, action);
        res.status(result.ok ? 200 : 500).json(result);
      } catch (err) {
        res.status(400).json({ ok: false, error: err.message });
      }
    });
  }

  return router;
}
