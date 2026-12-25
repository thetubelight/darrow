function lineTotal(product, quantity) {
  return product.price * quantity;
}

/** Gold members get 10% off. */
function applyDiscount(total, tier) {
  if (tier === 'gold') {
    return total - 10;
  }
  return total;
}

module.exports = { lineTotal, applyDiscount };
