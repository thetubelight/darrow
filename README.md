# Darrow

**See what your Node.js program actually did.** Darrow records a run and lets you investigate it inside VS Code:
which functions were called, which branches were taken, how async work progressed, what values were seen, and
where an error started.

Everything stays on your computer. No account, no telemetry, no uploads.

### Get the failure explained in plain words

On a failed request or run, press **Explain what happened** to read it as a short story, from the start to the failure.
It says what was recorded, not why it happened.

![A failed request told step by step](docs/images/failure-story.png)

![Code with recorded values and decisions](docs/images/code-view.png)

### Follow an error to where it started

![An error traced through the functions of a request](docs/images/error-trace.png)

### See each request's path and timing

![Request path and timeline](docs/images/request-overview.png)

## Quick start

1. Open your project folder in VS Code.
2. Press **Record with Darrow** at the bottom left and choose the script that starts your program.
3. Use your program (send a request, reproduce the bug).
4. Press **Darrow is recording — Stop**.
5. Run **Darrow: Open** from the Command Palette.

## Requirements

- VS Code 1.100 or newer.
- Node.js **22.15 or newer** to run your program. If it is not on your PATH, set `darrow.nodePath`.
- JavaScript (CommonJS or ES modules).

## What it understands

Express, Mongoose and MongoDB, Redis, jsonwebtoken, bcrypt, Zod, Joi, `fetch`, Axios and Cloudinary appear as named
steps and operations. Tested versions and limits are listed in [docs/integrations](docs/integrations/).

## Settings

| Setting | Meaning |
|---|---|
| `darrow.script` | Script that starts your program, relative to the workspace. Empty: you are asked. |
| `darrow.args` | Arguments passed to your program. |
| `darrow.nodePath` | Node.js executable to use. Empty: `node`. |

## Privacy and secrets

Values with names such as `password` or `token`, and common key formats, are hidden before anything is saved.
A number or yes/no value under a token count name such as `maxTokens` is kept, so it can be debugged.
For names Darrow cannot guess, add a `.darrowhide` file to your project, one name per line:

```
# names of things, not the secrets themselves
customerPin
internal*
```

A secret under a name that neither list matches **is saved**, so treat recordings like your logs.

## Limitations

- Not recorded: top-level module code, `eval`, generator functions, worker threads, child processes,
  `node_modules`, `&&` / `||` / `??` decisions, and changes to an object's properties.
- TypeScript run directly by Node is not recorded. With compiled TypeScript you see the compiled lines.
- Recording slows the program: an Express test server took about 35–50% longer per request, and CPU-heavy tight
  loops can be more than 100 times slower. Use it to investigate, not to run in production.
- Recording needs a trusted workspace; virtual workspaces are not supported.
- Tested on Windows and Linux. macOS has not been verified yet.

## Try it on a project with planted bugs

The repository has two sample backends: [examples/shop](examples/shop/) (no packages needed) and
[examples/store-api](examples/store-api/).

## Setup

Complete step by step guide to setup is available in [SETUP.md](docs/SETUP.md)

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) before sending a change.

## License

[MIT](LICENSE)
