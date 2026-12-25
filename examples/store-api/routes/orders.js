const express = require('express');
const { z } = require('zod');
const { Product, Order } = require('../models');
const { lineTotal, applyDiscount } = require('../pricing');
const { charge, exchangeRate } = require('../payments');

const router = express.Router();
const NewOrder = z.object({ items: z.array(z.object({ sku: z.string(), quantity: z.number().int().positive() })).min(1) });

async function priceItems(items) {
  const lines = [];
  for (const item of items) {
    const product = await Product.findOne({ sku: item.sku }).lean();
    lines.push({ sku: item.sku, total: lineTotal(product, item.quantity) });
  }
  return lines;
}

router.post('/', async function createOrder(req, res) {
  const input = NewOrder.safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Check the items' });

  const lines = await priceItems(input.data.items);
  const subtotal = lines.reduce((sum, line) => sum + line.total, 0);
  const total = applyDiscount(subtotal, req.user.tier) * (await exchangeRate());

  const order = await Order.create({ user: req.user.id, lines, total, status: 'new' });
  await charge(String(order._id), total);
  order.status = 'paid';
  await order.save();

  res.status(201).json({ id: order._id, total, status: order.status });
});

module.exports = router;
