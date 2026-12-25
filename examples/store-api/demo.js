// Sends the requests from README.md, one after another. Run it in a second terminal while the server records.
const BASE = `http://localhost:${Number(process.env.PORT) || 3000}`;

async function send(title, path, body, token) {
  const response = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
    body: JSON.stringify(body),
  });
  const answer = await response.json();
  console.log(`\n${title}\n  ${response.status} ${JSON.stringify({ ...answer, ...(answer.token && { token: '…' }) })}`);
  return answer;
}

async function main() {
  const person = { email: 'Asha@Example.com', password: 'open-sesame' };
  const { token } = await send('1. Register', '/auth/register', person);
  await send('2. Log in with the same details (should work)', '/auth/login', person);
  await send('3. Order 2 notebooks as a gold member (expect 216)', '/orders', { items: [{ sku: 'BOOK', quantity: 2 }] }, token);
  await send('4. Order 2 backpacks (should this be "paid"?)', '/orders', { items: [{ sku: 'BAG', quantity: 2 }] }, token);
  await send('5. Order a pen and something that does not exist', '/orders', { items: [{ sku: 'PEN', quantity: 1 }, { sku: 'LAMP', quantity: 1 }] }, token);
}

main().catch(() => console.log('Is the server running? Start it first (see README.md).'));
