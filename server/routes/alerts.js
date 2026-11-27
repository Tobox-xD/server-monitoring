import { Router } from 'express';

export function createAlertsRouter({ alertService }) {
  const router = Router();

  router.get('/', (_req, res) => {
    res.json(alertService.getState());
  });

  router.put('/', async (req, res) => {
    try {
      const state = await alertService.updateConfig(req.body || {});
      res.json({ ok: true, ...state });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  router.post('/test', async (_req, res) => {
    try {
      const result = await alertService.sendTestAlert();
      res.json(result);
    } catch (err) {
      res.status(502).json({ ok: false, error: err.message });
    }
  });

  return router;
}
