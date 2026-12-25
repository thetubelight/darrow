# Cloudinary integration

| | |
|---|---|
| Packages | `cloudinary` 2.x (tested 2.0.3, 2.12.1) |
| Node | 22.15, 22, 24 |
| Module systems | CommonJS and ES modules |
| Recorded | `upload`, `unsigned_upload`, `upload_stream`, `upload_large`, `destroy`, `rename`, success or failure, duration |
| Not recorded | API keys and secrets, signed URLs, file contents |
| Tests | `test/integrations.test.ts` (needs `openssl`; skipped without it) |

## Limits
- Tested against a local stand-in server, not the real service.
- AWS S3 is not observed.
