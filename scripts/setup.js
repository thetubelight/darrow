// Fills in your Marketplace publisher ID. Run once:
//   npm run setup -- <publisher-id> [github-username] [repository-name]
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const [publisher, user = 'thetubelight', repo = 'darrow'] = process.argv.slice(2);
const valid = (s) => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(s ?? '');
if (!valid(publisher) || !valid(user) || !valid(repo)) {
  console.error('Usage: npm run setup -- <publisher-id> [github-username] [repository-name]');
  process.exit(1);
}
const file = path.join(__dirname, '..', 'package.json');
const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
const url = `https://github.com/${user}/${repo}`;
pkg.publisher = publisher;
pkg.repository = { type: 'git', url: `${url}.git` };
pkg.homepage = `${url}#readme`;
pkg.bugs = { url: `${url}/issues` };
fs.writeFileSync(file, `${JSON.stringify(pkg, null, 2)}\n`);
console.log(`Set publisher "${publisher}" and repository ${url}`);
