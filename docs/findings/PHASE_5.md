# Phase 5 report: backend integrations

Exit criterion (ROADMAP): a representative backend fixture gives a coherent end-to-end execution history. Met on
`examples/store-api` with the command-line tool on Linux.

## Added
- Express lifecycle; Mongoose and the MongoDB driver; jsonwebtoken, bcrypt, bcryptjs; Zod, Joi; fetch, Axios;
  Cloudinary. Support details: `docs/integrations/`.
- Overview tab: errors, the path of the request, a timeline.
- `examples/store-api`: a test project with planted bugs.

## Checked
- 84 automated tests pass on Node 22.15.0, 22.24.0 and 24.24.0 with the newest library versions.
- The same suite on Node 22.24.0 with the oldest supported versions of the libraries. Three test programs had to
  be changed there, because they used things those versions lack (Express 4 does not catch `async` errors;
  bcryptjs 2 has no named ES exports). Redis was not lowered below the versions above.
- The screen by eye in code-server on Linux, light and dark, wide and narrow.
- Overhead: an Express server took about 35 to 50% longer per request with recording on.

## Not checked
- Desktop VS Code, Windows, macOS, a screen reader.
- Real Cloudinary; the automatic MongoDB download the test project uses when `MONGO_URL` is not set.
