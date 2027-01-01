# Privacy and security requirements

## 1. Privacy promise

Darrow is local-first. By default:
- recording is explicit;
- traces are stored locally;
- source and trace data are not uploaded;
- no account is required;
- no telemetry is collected;
- no external service is required after installation.

Do not make absolute claims such as “perfect privacy” or “cannot leak data.” The product must explain what it captures and provide controls.

## 2. Threat model

Protect against:
- accidental capture of credentials, tokens, passwords or personal data;
- untrusted trace files crafted to exhaust memory or exploit parsers;
- malicious workspace code attempting to abuse extension/webview privileges;
- webview message injection;
- accidental network transmission;
- trace remnants after deletion;
- excessive capture creating denial-of-service-like overhead.

MVP is not a sandbox for safely executing hostile applications. Users run their own project code.

## 3. Redaction pipeline

Redaction must occur before persistent storage.

Pipeline:
1. Instrumentation proposes a value/metadata capture.
2. Capture policy checks category and user configuration.
3. Redactor evaluates field names, known secret patterns and configured rules.
4. Snapshotter applies depth/size limits.
5. Recorder persists the sanitized representation.
6. UI displays the recorded quality/status.

Never persist raw values and redact only at display time.

## 4. Default sensitive exclusions

- Passwords and password inputs.
- JWT/access/refresh tokens. Exception: a number or yes/no value under a token count name (`maxTokens`,
  `token_count`) is kept; text under the same name is still hidden.
- API keys, secrets and private keys.
- Authorization and proxy-authorization headers.
- Cookies and set-cookie values.
- Database credentials/connection strings.
- Cloud provider credentials.
- Signed URLs and credential-bearing query parameters.
- Environment variables by default.
- Request/response bodies by default.
- Full database documents by default.

Use case-insensitive key matching and configurable custom rules. Pattern matching alone is insufficient; use known integration-specific redaction.

## 5. Snapshot safety

- Do not invoke getters or `toJSON()` by default.
- Bound recursion depth and collection size.
- Detect cycles.
- Avoid proxy traps where possible.
- Do not retain arbitrary runtime objects.
- Do not store binary buffers without explicit bounded policy.
- Mark truncation and unsupported types.
- Ensure errors thrown during snapshotting do not escape into application code.

## 6. VS Code webview security

- Restrict local resource roots.
- Set a strict Content Security Policy.
- No remote scripts, fonts or network-loaded dependencies.
- Validate every incoming message against a schema.
- Allowlist commands.
- Never accept arbitrary filesystem paths or shell commands from the webview.
- Do not expose secrets in webview HTML or message payloads.
- Use VS Code URI conversion for local resources.

## 7. Network behaviour

MVP must not open a remote listener or transmit traces.
Package installation/update may use the user's configured package/marketplace infrastructure, but Darrow's recording functionality must not depend on external network access.

If future network features are proposed, they require a separate ADR, explicit opt-in, security review and clear data-flow disclosure.

## 8. Retention and deletion

- User can delete individual recordings.
- Provide a configurable local retention policy.
- Avoid deleting files outside Darrow's storage directory.
- Explain that secure erasure cannot be guaranteed on SSDs/filesystems.
- Ensure partial traces can be cleaned up.
- Do not store trace files inside the source repository by default.

## 9. Dependency and supply-chain policy

- Prefer maintained, free/open-source dependencies.
- Review licence compatibility.
- Pin or lock dependencies for reproducible builds.
- Avoid unnecessary runtime dependencies.
- Audit dependency changes.
- No paid SDKs or hosted proprietary services.
- Generate a dependency inventory/SBOM when release tooling is established.
