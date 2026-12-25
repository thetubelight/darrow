# Phase 2: recorder and CLI

Exit (ROADMAP): reproducible traces can be created and queried without a UI.

1. Move the proven instrumentation into `src/`, emitting schema version 1.
2. Storage comparison (ADR 0006), including removal of a single execution (ADR 0011).
3. Apply the retention and reduced-detail rules while recording.
4. Start, stop, finalise; partial traces; delete recordings.
5. CLI inspection readable by a developer who does not know Darrow's internals.
6. Reduce the recursion-depth cost, so recording is less likely to overflow a program.
7. Carry over every Phase 0 test. Check Ctrl+C on Windows by hand.
