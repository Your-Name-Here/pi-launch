# Testing

`npm test` runs the complete deterministic suite, including launcher integration
smoke tests. The integration tests use temporary agent directories and fake Pi
executables, so they do not require a local Pi installation.

The strict `npm run coverage` threshold intentionally applies only to the pure
logic modules listed in its `c8 --include` options. Launcher orchestration,
Pi SDK discovery, child-process behavior, and the companion extension are
covered by integration assertions but are excluded from that unit threshold
because subprocess and filesystem timing paths do not produce a stable,
meaningful percentage across Node versions and operating systems.

`npm run coverage:integration` runs the orchestration smoke tests under c8 and
publishes an informational report without a percentage gate. CI reports both
coverage scopes separately.
