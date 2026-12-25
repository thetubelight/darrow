const jwt = require('jsonwebtoken');

const SECRET = process.env.JWT_SECRET || 'demo-secret-for-local-use-only';

function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return res.status(401).json({ error: 'Sign in first' });
  try {
    req.user = jwt.verify(header.slice(7), SECRET);
    next();
  } catch (error) {
    res.status(401).json({ error: 'Sign in again' });
  }
}

const tokenFor = (user) => jwt.sign({ id: String(user._id), tier: user.tier }, SECRET, { expiresIn: '1h' });

module.exports = { requireAuth, tokenFor };
