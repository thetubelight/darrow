const mongoose = require('mongoose');
const { Product } = require('./models');

/** Uses MONGO_URL if you have MongoDB; otherwise starts a temporary one in memory. */
async function connect() {
  let url = process.env.MONGO_URL;
  if (!url) {
    const { MongoMemoryServer } = require('mongodb-memory-server');
    console.log('Starting a temporary MongoDB (the first run downloads it, which can take a few minutes)…');
    url = (await MongoMemoryServer.create()).getUri('store');
  }
  await mongoose.connect(url);
  await mongoose.connection.db.dropDatabase();
  await Product.insertMany([
    { sku: 'PEN', name: 'Pen', price: 10, stock: 100 },
    { sku: 'BOOK', name: 'Notebook', price: 120, stock: 40 },
    { sku: 'BAG', name: 'Backpack', price: 1500, stock: 3 },
  ]);
}

module.exports = { connect };
