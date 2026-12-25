const axios = require('axios');

const BASE = `http://127.0.0.1:${Number(process.env.PORT) || 3000}/mock`;

async function charge(orderId, amount) {
  const response = await fetch(`${BASE}/charges`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ orderId, amount }),
  });
  return response.json();
}

async function exchangeRate() {
  const { data } = await axios.get('/rate', { baseURL: BASE });
  return data.rate;
}

module.exports = { charge, exchangeRate };
