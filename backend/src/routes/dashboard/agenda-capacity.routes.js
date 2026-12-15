const router = require('express').Router();
const prisma = require('../../lib/prisma');
const { getConfig, updateConfig, PolicyError } = require('../../services/agenda-capacity-config.service');

async function capacityConfig(req, res, next) {
  const tenantId = req.tenant?.tenantId;
  if (!tenantId || !req.access?.capabilities?.administration) {
    return res.status(403).json({ error: 'Necesitas acceso de administración al establecimiento.' });
  }
  try {
    const config = req.method === 'PUT'
      ? await updateConfig(prisma, tenantId, req.body)
      : await getConfig(prisma, tenantId);
    res.set('Cache-Control', 'no-store').json(config);
  } catch (error) {
    if (error instanceof PolicyError) return res.status(error.status).json({ error: error.message });
    next(error);
  }
}
router.get('/agenda-capacity', capacityConfig);
router.put('/agenda-capacity', capacityConfig);
module.exports = router;
