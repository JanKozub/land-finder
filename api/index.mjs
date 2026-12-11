// Vercel function for every /api/* path without a file of its own (see the rewrite in vercel.json).
// The code is server/functions/api.ts, bundled into api/_build by `pnpm build:functions`: Vercel compiles
// function files one by one and does not bundle them, and this ESM project imports without file extensions.
import handler from "./_build/api.mjs";

export default handler;
