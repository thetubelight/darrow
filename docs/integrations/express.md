# Express integration

| | |
|---|---|
| Packages | `express` 4.17 to 5.x (tested 4.17.3, 4.22.3 by hand, 5.3.0) |
| Node | 22.15, 22, 24 |
| Module systems | CommonJS and ES modules |
| Recorded | middleware, handler and error-handler steps, route pattern, errors passed to `next`, response status and sender, duration |
| Not recorded | headers, cookies, request and response bodies |
| Tests | `test/integrations.test.ts`, `test/record.test.ts` |

## Limits
- Express 4 does not catch errors from `async` functions; such an error stops the program, with or without Darrow.
- Steps inside a mounted sub-application or router are listed; the router itself is not a step.
- Recording adds noticeable time to each request (about 35 to 50% in our small benchmark).
