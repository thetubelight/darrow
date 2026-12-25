// Stands in for a database.
'use strict';
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const orders = {
  101: { customerId: 1, items: [{ sku: 'PEN', quantity: 3 }, { sku: 'BOOK', quantity: 1 }] },
  102: { customerId: 2, items: [{ sku: 'BOOK', quantity: 2 }, { sku: 'BAG', quantity: 1 }] },
  103: { customerId: 1, items: [{ sku: 'PEN', quantity: 1 }, { sku: 'LAMP', quantity: 1 }] },
};
const customers = {
  1: { name: 'Asha', tier: 'regular' },
  2: { name: 'Ravi', tier: 'gold' },
};
const products = { PEN: { price: 20 }, BOOK: { price: 250 }, BAG: { price: 900 } };

async function findOrder(id) { await wait(15); return orders[id]; }
async function findCustomer(id) { await wait(10); return customers[id]; }
async function findProduct(sku) { await wait(25); return products[sku]; }

module.exports = { findOrder, findCustomer, findProduct };
