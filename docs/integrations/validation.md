# Validation integration

| | |
|---|---|
| Packages | `zod` 4.x (tested 4.0.17, 4.6.7); `joi` 17.x and 18.x (17.13.9, 18.3.2) |
| Node | 22.15, 22, 24 |
| Module systems | zod: CommonJS only. joi: CommonJS and ES modules |
| Recorded | whether the check passed, which fields did not and why |
| Not recorded | the input |
| Tests | `test/integrations.test.ts` |

## Limits
- zod loaded with `import`, and `zod/mini`, cannot be observed; the recording says so. zod 3 is reported as too old.
- Only `parse`, `safeParse` and their async forms (zod), `validate` and `validateAsync` (joi).
