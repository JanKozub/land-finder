import path from "node:path";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/**
 * Serves /api/* from the Hono app inside the Vite dev server, in one process, so the embedded PGlite database
 * is opened only once; in production the same app runs as a Vercel function (server/functions/api.ts).
 */
function apiDevPlugin(): Plugin {
  return {
    name: "land-finder-api-dev",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = req.url ?? "";
        if (url !== "/api" && !url.startsWith("/api/")) return next();
        try {
          const mod = (await server.ssrLoadModule("/server/api/dev-entry.ts")) as { handle: (r: Request) => Promise<Response> };
          const { getRequestListener } = await import("@hono/node-server");
          await getRequestListener(mod.handle)(req, res);
        } catch (err) {
          next(err);
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), ...(mode === "test" ? [] : [apiDevPlugin()])],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      "@shared": path.resolve(import.meta.dirname, "shared"),
    },
  },
  server: {
    // PGlite writes its data files here; they must not trigger rebuilds.
    watch: { ignored: ["**/.data/**", "**/.vercel/**"] },
  },
  test: {
    environment: "node",
    include: ["server/**/*.test.ts", "shared/**/*.test.ts", "tests/**/*.test.ts"],
    testTimeout: 30_000,
    // DB tests boot an in-memory Postgres and apply every migration in beforeAll; on a busy machine 10 s is not enough.
    hookTimeout: 60_000,
  },
}));
