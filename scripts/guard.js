// Stops packaging or publishing while package.json still holds placeholders.
'use strict';
const pkg = require('../package.json');

if (/YOUR-PUBLISHER-ID/.test(JSON.stringify(pkg))) {
  console.error('package.json still has placeholders. Run: npm run setup -- <publisher-id>');
  process.exit(1);
}
