# JWT and password integration

| | |
|---|---|
| Packages | `jsonwebtoken` 8.x and 9.x (8.5.1, 9.0.3); `bcrypt` 5.x and 6.x (5.1.1, 6.0.0); `bcryptjs` 2.4 and 3.x (2.4.3, 3.0.3) |
| Node | 22.15, 22, 24 |
| Module systems | CommonJS; ES modules for all three |
| Recorded | `sign`, `verify`, `hash`, `compare`, whether a password matched, cost, failure, duration |
| Not recorded | passwords, hashes, salts, tokens, claims, keys |
| Tests | `test/integrations.test.ts` |

## Limits
- `jose` and Argon2 are not observed.
