# Darrow test shop

A tiny web server with three problems, to try Darrow on. It needs no packages.

## Try it

1. In VS Code choose **File → Open Folder** and open this `shop` folder.
2. Press **Record with Darrow** at the bottom left (or run **Darrow: Record Program** from the command palette) and
   choose `server.js`.
3. Open http://localhost:3000 and click each of the four orders.
4. Press **Darrow is recording — Stop**.
5. Run **Darrow: Open**.

## What to find (try before reading further)

- Order 103 fails. Where does it go wrong, and which value was missing?
- Order 102 is for a gold customer, who should get 10 percent off. Is the total right?
- Orders take longer the more items they have. Why?

<details><summary>Answers</summary>

- 103: `findProduct("LAMP")` returns `undefined`; reading `product.price` in `checkout` throws.
- 102: the discount subtracts 10 rupees, not 10 percent (`pricing.js`).
- Each product is looked up one after another, 25 ms each, instead of all at once.

Order 999 does not exist and correctly answers 404.
</details>
