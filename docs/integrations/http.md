# fetch and Axios integration

| | |
|---|---|
| Packages | Node's `fetch`; `axios` 1.7 or newer (tested 1.7.0, 1.23.0) |
| Node | 22.15, 22, 24 |
| Module systems | CommonJS and ES modules |
| Recorded | method, address without query string or user info, status, duration, failure |
| Not recorded | headers, bodies, query strings |
| Tests | `test/integrations.test.ts` |

## Limits
- `http.request` used directly is not observed.
- Long random or secret-looking parts of an address are hidden; other private text in a path is not recognised.
