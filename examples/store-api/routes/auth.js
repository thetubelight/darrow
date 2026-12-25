const express = require('express');
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const { User } = require('../models');
const { tokenFor } = require('../middleware/auth');

const router = express.Router();
const Credentials = z.object({ email: z.email(), password: z.string().min(6) });

router.post('/register', async function register(req, res) {
  const input = Credentials.safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Check the email and password' });

  const email = input.data.email.toLowerCase();
  const passwordHash = await bcrypt.hash(input.data.password, 10);
  const user = await User.create({ email, passwordHash, tier: 'gold' });
  res.status(201).json({ token: tokenFor(user) });
});

router.post('/login', async function login(req, res) {
  const input = Credentials.safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Check the email and password' });

  const user = await User.findOne({ email: input.data.email });
  if (!user) return res.status(401).json({ error: 'Wrong email or password' });

  const matches = await bcrypt.compare(input.data.password, user.passwordHash);
  if (!matches) return res.status(401).json({ error: 'Wrong email or password' });
  res.json({ token: tokenFor(user) });
});

module.exports = router;
