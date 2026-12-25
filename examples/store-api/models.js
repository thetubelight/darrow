const mongoose = require('mongoose');

const User = mongoose.model('User', new mongoose.Schema({ email: String, passwordHash: String, tier: String }));
const Product = mongoose.model('Product', new mongoose.Schema({ sku: String, name: String, price: Number, stock: Number }));
const Order = mongoose.model('Order', new mongoose.Schema({ user: String, lines: Array, total: Number, status: String }));

module.exports = { User, Product, Order };
