// A very small shop, with three bugs to find using Darrow. No packages to install.
'use strict';
const http = require('node:http');
const { findOrder, findCustomer, findProduct } = require('./data');
const { priceOrder } = require('./pricing');

async function loadOrder(id) {
  const order = await findOrder(id);
  if (!order) {
    const error = new Error(`there is no order ${id}`);
    error.status = 404;
    throw error;
  }
  return order;
}

async function checkout(id) {
  const order = await loadOrder(id);
  const customer = await findCustomer(order.customerId);
  const lines = [];
  for (const item of order.items) {
    const product = await findProduct(item.sku);
    lines.push({ sku: item.sku, price: product.price, quantity: item.quantity });
  }
  return { order: id, customer: customer.name, total: priceOrder(lines, customer) };
}

const HOME = `<h1>Darrow test shop</h1><ul>
<li><a href="/checkout/101">Order 101</a></li>
<li><a href="/checkout/102">Order 102 (a gold customer)</a></li>
<li><a href="/checkout/103">Order 103</a></li>
<li><a href="/checkout/999">Order 999</a></li></ul>`;

const server = http.createServer(async (request, response) => {
  const match = /^\/checkout\/(\d+)$/.exec(request.url);
  if (!match) {
    response.writeHead(request.url === '/' ? 200 : 404, { 'content-type': 'text/html' });
    response.end(request.url === '/' ? HOME : 'not found');
    return;
  }
  try {
    const result = await checkout(Number(match[1]));
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify(result));
  } catch (error) {
    response.writeHead(error.status || 500, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ error: error.message }));
  }
});

server.listen(Number(process.env.PORT || 3000), () => {
  console.log(`Shop running: open http://localhost:${server.address().port} in your browser`);
});
