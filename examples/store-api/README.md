# Store API: a small backend with bugs, for trying Darrow

It uses Express, Mongoose, JWT, bcrypt, Zod, fetch and axios. No account or database setup is needed.

## Try it

1. Open this folder in VS Code and run `npm install` in its terminal.
2. Run **Darrow: Open**, press **Record**, and choose `server.js`.
3. Wait for `Store API ready` in the terminal.
4. Open a **second** terminal and run `node demo.js`.
5. Go back to the recording terminal, stop it, and look at the requests in Darrow.

The first start downloads a temporary MongoDB (about 100 MB, once). If you already have MongoDB running,
set `MONGO_URL` (for example `mongodb://127.0.0.1:27017/store`) and nothing is downloaded. **The database
named there is emptied every start**, so do not point it at data you care about.

## What is wrong with it

Try to find each one in Darrow before opening the answers.

1. Request 2: logging in right after registering fails.
2. Request 3: the price is not 216.
3. Request 4: the answer says "paid". Was it?
4. Request 5: "Something went wrong". What, and where?
5. Request 5 (or an order with more items): why would a long order be slow?

<details><summary>Answers</summary>

1. Register stores the email in lower case; login searches for it as typed. The query finds nothing.
2. `applyDiscount` takes 10 off instead of 10 %.
3. The payment service answered 402 and the code never looks. `fetch` does not fail for that.
4. There is no product `LAMP`, so `product` is `null` in `lineTotal`.
5. `priceItems` asks the database once per item, one after another.
</details>
