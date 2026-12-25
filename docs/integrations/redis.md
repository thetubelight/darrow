# Redis integration

| | |
|---|---|
| Packages | `ioredis` 5.x (tested 5.11); `redis` 5.12 or newer (tested 5.12) |
| Node | 22.15, 22, 24 |
| Module systems | CommonJS and ES modules |
| Recorded | command name, key names, success or failure, duration, calling function |
| Not recorded | stored values, replies, passwords, script bodies, connection details |
| Tests | `test/redis.test.ts` (needs `redis-server`; skipped without it) |

## Limits
- Replies are not copied from the library; what your code receives appears on its `await` line.
- Key parts after words such as `session:` or `token:` are hidden. Other secrets inside keys are not recognised.
- A `redis` transaction appears as one `MULTI` entry with its size; `redis` does not report `QUIT`.
- Commands a library sends on its own in the background (checks, queue polling) are left out.
- Cluster and Sentinel setups are untested.
- Older `redis` versions are reported in the recording as not observed.
