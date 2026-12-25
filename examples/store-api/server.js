const express = require('express');
const { connect } = require('./db');
const { requireAuth } = require('./middleware/auth');
const auth = require('./routes/auth');
const orders = require('./routes/orders');
const payments = require('./routes/payments-mock');

const PORT = Number(process.env.PORT) || 3000;
const app = express();
app.use(express.json());

app.use('/auth', auth);
app.use('/orders', requireAuth, orders);
app.use('/mock', payments);

app.use(function handleError(error, req, res, next) {
  res.status(500).json({ error: 'Something went wrong' });
});

async function main() {
  await connect();
  app.listen(PORT, () => console.log(`Store API ready on http://localhost:${PORT}`));
}
main();
