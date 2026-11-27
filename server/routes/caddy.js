import { Router } from 'express';

export function createCaddyRouter({ caddyService }) {
  const router = Router();

  router.get('/', async (_req, res, next) => {
    try {
      res.json(await caddyService.readCaddyfile());
    } catch (err) {
      next(err);
    }
  });

  router.put('/', async (req, res) => {
    try {
      const { content, validate = true, reload = true } = req.body || {};
      const result = await caddyService.saveCaddyfile(content, { validate, reload });
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  router.post('/validate', async (_req, res, next) => {
    try {
      const result = await caddyService.validateCaddy();
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/reload', async (_req, res, next) => {
    try {
      const result = await caddyService.reloadCaddy();
      res.status(result.ok ? 200 : 500).json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
