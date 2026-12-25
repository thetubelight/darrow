# ADR 0017: `.darrowhide`, the project's own list of secret names

- Status: Accepted by the owner (2026-12-23)

One name per line in the project root, `*` as wildcard, `#` for comments, matched against whole names without
regard to case: parameters, object properties, map keys, receiving variables of `await`, functions (their
result) and Redis key parts. It only adds to the built-in rules; there is no way to un-hide.

- A value hidden once is remembered for the run and hidden where the same text appears again.
- It cannot reach back: a value that passed under another name first has already been saved.
- A line that is not a name, or a file that cannot be read, stops the run.
- Entries that matched nothing are reported after the run.
