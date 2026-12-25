// Stands in for an outside payment service, so the example needs no account or internet.
const express = require('express');

const router = express.Router();

router.post('/charges', function createCharge(req, res) {
  if (req.body.amount > 2000) return res.status(402).json({ paid: false, reason: 'card limit' });
  res.json({ paid: true });
});

router.get('/rate', function rate(req, res) {
  res.json({ rate: 1 });
});

module.exports = router;
