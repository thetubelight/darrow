# Changelog

## 0.2.1

- Fixed: token counts such as `maxTokens` and `token_count` were hidden as secrets. Numbers and yes/no values
  under these names are now shown; text under them is still hidden.
- A recording that ends above its size limit now says so, in the terminal and in the Darrow tab.
- Internal cleanup and updated documents.

## 0.2.0

- **Explain what happened:** a plain-language, step-by-step story of a failed run or request, with links to the code
  and back to the recording. Follows your light or dark theme.
- The story is laid out as foldable steps with a status mark, like a build log. Steps that went wrong start open.
- Easier to read: the call list opens down to the failure, the error card carries "Explain what happened", short
  `Promise` callbacks are folded out of the timeline, and value notes in the code are quieter.
- The story says which call returned nothing when the error is about a missing value, and links to the failing step.
- Fixed: an error received by an Express error handler was described as not linked to anything. The handler is now
  named.
- Fixed: of two recordings made within the same second, the older one could be shown as the newest.
- Fixed: a Darrow tab left in the background now shows the new recording after you record again.
- Fixed: "Show in recording" and "Show full recording" now go to the right place when the Darrow tab is in the
  background, and no longer switch on "All projects" by themselves.
- Fixed: in a narrow window, choosing a function now brings its code into view.
- An empty recording now says why, in the terminal and in the Darrow tab. Files that are outside the recorded
  folder, or that Darrow could not prepare, are no longer left out without a word.

## 0.1.1

- Added screenshots to the README.

## 0.1.0

First public release.

- Record a Node.js program from VS Code or the command line.
- Investigate calls, branches, loops, async work, values and errors.
- Named steps for Express, Mongoose/MongoDB, Redis, jsonwebtoken, bcrypt, Zod, Joi, fetch, Axios and Cloudinary.
- Secrets hidden before saving, extendable with `.darrowhide`.
