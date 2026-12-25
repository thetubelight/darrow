# Framework and library integration specification

## 1. Integration philosophy

Darrow deeply instruments the developer's application code and adds shallow, meaningful visibility at framework/library boundaries.

It does **not** trace dependency internals.

A supported integration should answer:
- Which request or execution initiated this operation?
- Which application function called it?
- What operation was issued?
- What was it waiting for?
- How long did it take, if measurable?
- Did it succeed, fail, time out or cancel?
- What safe metadata or error information was observed?
- How did the outcome affect application execution?

## 2. Three visibility layers

1. Application execution: user's own functions, branches, values, exceptions.
2. Framework lifecycle: request, route, middleware, handler, response.
3. Library operation: database query, hash/compare, token sign/verify, HTTP request, upload, cache command, job lifecycle.

No fourth layer for dependency internal implementation is planned.

## 3. Adapter contract

Each adapter must:
- Have a stable integration ID and version.
- Declare supported package/runtime version ranges.
- Detect whether the package is present and supported.
- Hook only documented/public boundaries where possible.
- Preserve receiver (`this`), arguments, return value, thrown error and Promise behaviour.
- Emit normalized operation lifecycle events.
- Link to current execution context only when reliable.
- Apply redaction before persistence.
- Have unit, compatibility and integration tests.
- Be independently disableable.
- Fail safely if adapter initialization fails.

Conceptual interface:

```ts
interface IntegrationAdapter {
  id: string;
  version: string;
  detect(context: RuntimeContext): DetectionResult;
  install(context: AdapterContext): AdapterHandle;
  describeSupport(): SupportDeclaration;
}
```

Do not freeze this exact interface before a real adapter is implemented.

## 4. Initial integration priorities

### Priority A: representative MVP backend stack

| Category | Candidate | Events to expose |
|---|---|---|
| HTTP | Express | request start, route/middleware/handler, response status, error |
| Database | Mongoose / MongoDB driver | query/command category, duration, outcome, safe metadata |
| Auth | `jsonwebtoken` or `jose` | sign/verify operation and outcome; no token/secret |
| Password | bcrypt/bcryptjs | hash/compare operation, duration and outcome; no password |
| Validation | Zod or Joi | validation invocation and safe issue summary |
| HTTP client | native `fetch`, Axios | request/response/error/duration; redacted metadata |
| Storage | Cloudinary | upload operation, result/failure and safe resource metadata |

Express, Mongoose, Cloudinary and the other examples are not an exclusive ecosystem. They define a representative initial stack, not the limit of future support.

### Priority B: next expansion
- Fastify and NestJS.
- PostgreSQL and Prisma.
- Redis/ioredis.
- AWS S3.
- Socket.IO and `ws`.
- BullMQ.

### Later candidates
- Passport.js, Argon2, more ORMs/drivers, messaging providers, additional job systems and framework adapters.

## 5. Generic coverage versus named integrations

Darrow should not require a named adapter for every dependency.

Three mechanisms:
1. Core application instrumentation provides function and async context around arbitrary libraries.
2. Generic operation boundaries may expose basic timing/outcome where the API shape is safely interceptable.
3. Named adapters add semantic labels and safe domain metadata for important packages.

Do not claim semantic support for a package merely because its function call appears in the application trace.

## 6. Example operation event

Illustrative only:

```json
{
  "category": "operation",
  "kind": "operation.fail",
  "integration": "cloudinary",
  "operation": "upload",
  "status": "failed",
  "durationMs": 842,
  "applicationCallsite": {
    "file": "src/services/avatar.js",
    "function": "uploadAvatar"
  },
  "metadata": {
    "resourceType": "image"
  },
  "error": {
    "name": "UploadError",
    "message": "..."
  }
}
```

## 7. Privacy by integration

- JWT: never capture raw token, signing key, secret or authorization credential.
- bcrypt/Argon2: never capture raw passwords; avoid persisting hashes by default.
- Cloudinary/S3: never capture API keys, secret keys, signed URLs or private credentials.
- MongoDB: no full document capture by default; field allowlist/denylist and size limits.
- fetch/Axios: redact authorization, cookie, set-cookie, proxy authorization and configured sensitive headers; request/response bodies omitted by default.
- Redis: redact connection credentials and sensitive command arguments.
- Validation: avoid dumping raw input; show safe issue paths/messages with configurable masking.

## 8. Framework support levels

- Level 1: user's application code instrumentation.
- Level 2: lifecycle/operation integration.
- Level 3: framework/dependency internal tracing.

MVP targets Levels 1 and 2. Level 3 is explicitly out of scope.

## 9. Support declaration

Every adapter must publish:
- package name;
- tested package versions;
- tested Node versions;
- CommonJS/ESM support;
- supported operation types;
- known limitations;
- privacy fields omitted;
- test fixture location.

No “works with all versions” claims.

## 10. Integration completion criteria

An adapter is not complete until:
- operation detection works;
- correct parent request/context is linked;
- success and failure paths work;
- thrown/rejected errors are preserved;
- timing is plausible and measured;
- sensitive fields are redacted before storage;
- unsupported versions are clearly reported;
- no meaningful application behaviour changes;
- overhead is measured.
