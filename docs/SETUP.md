# Setting up Darrow

Darrow records a run of your Node.js program and lets you see what happened inside VS Code. Everything stays on your
computer.

## You need

- [VS Code](https://code.visualstudio.com/) 1.100 or newer
- [Node.js](https://nodejs.org/) 22.15 or newer
- A JavaScript project (CommonJS or ES modules)

## Install

Open the **Extensions** view in VS Code, search for **Darrow** and click **Install**. Or run:

```
code --install-extension thetubelight.darrow
```

## Record your first run

1. Open your project folder in VS Code and trust it.
2. Click **Record with Darrow** at the bottom left.
3. Choose the file that starts your program, for example `server.js`.
4. Use your program in the way that shows the problem.
5. Click **Darrow is recording — Stop**.
6. Open the Command Palette (`Ctrl+Shift+P`, or `Cmd+Shift+P` on a Mac) and run **Darrow: Open**.

Failed requests are marked. Select one to see the functions that ran, the values they saw and where the error
started. From version 0.2.0, **Explain what happened** tells the same failure step by step in plain words.

## Try an example

The examples have bugs planted on purpose. Get them with:

```
git clone https://github.com/thetubelight/darrow.git
```

- [`examples/shop`](examples/shop/) needs no packages. Start here.
- [`examples/store-api`](examples/store-api/) is a larger backend using Express and MongoDB.

Each folder has a README with the steps.

## Settings

| Setting | Use it to |
|---|---|
| `darrow.script` | Always record the same start file instead of being asked |
| `darrow.args` | Pass arguments to your program |
| `darrow.nodePath` | Point to Node.js if VS Code cannot find it |

## Keeping secrets out

Darrow hides values with names such as `password` or `token` before saving them. To hide other names, add a
`.darrowhide` file to your project with one name per line:

```
customerPin
internal*
```

A secret under a name Darrow does not recognise **is saved**, so treat recordings like log files.

## If something does not work

| Problem | What to do |
|---|---|
| "Node.js was not found" or a version message | Install Node.js 22.15 or newer, or set `darrow.nodePath` |
| Recording will not start | Open a folder and mark the workspace as trusted |
| "None of your functions ran" | Use the program before stopping, and check you chose the right start file |
| Code is missing from a recording | Top-level code, worker threads, child processes, generators and `node_modules` are not recorded. TypeScript run directly is not recorded either |
| The program is slow while recording | This is expected, especially for heavy loops. Don't record in production |

Still stuck? [Open an issue](https://github.com/thetubelight/darrow/issues). Don't attach recordings, since they can
contain private data.

## Run from source

For contributing, or for using Darrow from the command line:

```
git clone https://github.com/thetubelight/darrow.git
cd darrow
npm ci
npm test
```

Press `F5` in VS Code to open a window with your build of the extension.

To use the command line, run `npm link` in the `darrow` folder, then in your own project:

```
darrow run server.js     # use your program, then press Ctrl+C
darrow show              # list what happened
darrow show 3            # details of one request or run
darrow help
```