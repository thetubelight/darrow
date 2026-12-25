'use strict';

function discountFor(customer) {
  if (customer.tier === 'gold') return 10; // meant as 10 percent
  return 0;
}

function priceOrder(lines, customer) {
  let total = 0;
  for (const line of lines) {
    total += line.price * line.quantity;
  }
  const discount = discountFor(customer);
  total = total - discount;
  return total;
}

module.exports = { priceOrder };
