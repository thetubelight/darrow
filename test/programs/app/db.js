'use strict';
const bcrypt = require('bcryptjs');
const hashes = { slow: bcrypt.hashSync('pw-slow', 4), fast: bcrypt.hashSync('pw-fast', 4), wrong: bcrypt.hashSync('pw-wrong', 4) };
function row(id) { return { id, passwordHash: hashes[id] }; }
exports.findUser = async function findUser(id, delay) {
  await new Promise((r) => setTimeout(r, delay));
  return row(id);
};
