# MongoDB and Mongoose integration

| | |
|---|---|
| Packages | `mongoose` 8.x and 9.x (tested 8.24.15, 9.13.6); `mongodb` 6.x and 7.x (tested through those) |
| Node | 22.15, 22, 24 |
| Module systems | CommonJS and ES modules |
| Recorded | operation, model or collection, names of the fields searched by, how many documents were found or changed, duration, failure |
| Not recorded | documents, filter values, update values, connection strings |
| Tests | `test/integrations.test.ts` (needs `mongod`; skipped without it) |

## Limits
- With the plain driver, cursor reads are recorded only for `toArray()`; iterating a cursor is not.
- Operations on a session or transaction are not shown as a group.
