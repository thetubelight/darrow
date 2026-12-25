# Phase 2 findings

## Exit criterion
Reproducible recordings can be created and queried without a UI: met.

## Verified on Linux (Node 22.15, 22, 24)
- 47 tests: unchanged program behaviour, source lines, async parents, request isolation, redaction, size limit,
  Ctrl+C in a real terminal, deletion safety, damaged recordings.
- Stress: 398 third-party files compile with no added lines; a server behaves identically with every
  dependency recorded (about 126,000 calls).
- Recursion depth under recording is not lower than without (the recorded program gets `--stack-size=2000`;
  official Windows builds reserve 8 MB of stack, checked from the executable headers).

## Not verified
- Windows and macOS: not run for Phase 2. Ctrl+C on Windows in particular.
- A real project of realistic size.
- No independent review; the author reviewed.

## Added after the first Phase 2 delivery
`.darrowhide`, the Redis integration and the recording index (ADR 0014, 0016, 0017). Now 59 tests, on the same
three Node versions, against Redis 7.0. BullMQ itself has not been tried.

## Limits
- Overhead: see ADR 0013.
- A program killed suddenly can lose the last 100 ms of events; the recording says it is incomplete.
- `darrow show` loads one whole execution into memory.
- Recorded source lines are stored; quoted text is masked only on lines that mention secrets.
