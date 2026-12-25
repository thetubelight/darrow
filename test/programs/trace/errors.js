'use strict';
const users = new Map([[1, { id: 1, name: 'Asha', cart: [{ price: 40, qty: 2 }, { price: 15, qty: 0 }] }]]);
async function findUser(id) {
  await new Promise((r) => setTimeout(r, 5));
  return users.get(id);
}
function lineTotal({ price, qty }) {
  if (qty <= 0) throw new RangeError('quantity must be positive');
  return price * qty;
}
function total(cart) {
  let sum = 0;
  for (const item of cart) sum += lineTotal(item);
  return sum;
}
async function checkout(userId, apiKey) {
  const user = await findUser(userId);
  try {
    return total(user.cart);
  } catch (error) {
    throw new Error('checkout failed: ' + error.message);
  }
}
checkout(1, 'sk_live_abcdefgh12345678').catch((e) => console.log(e.message));
