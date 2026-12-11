// Vercel function behind /api/tick. The code is server/functions/tick.ts, bundled into api/_build by
// `pnpm build:functions` (see api/index.mjs for the reason).
import handler from "./_build/tick.mjs";

export default handler;
