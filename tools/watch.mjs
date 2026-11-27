import esbuild from "esbuild";

/**
 * Starts parallel esbuild watch contexts for Disjunctus JS and modular CSS bundles,
 * disposing both contexts cleanly on SIGINT/SIGTERM.
 *
 * @returns {Promise<void>} Resolves once initial watch mode starts.
 */
async function startWatch() {
  const [jsCtx, cssCtx] = await Promise.all([
    esbuild.context({
      entryPoints: ["src/module.ts"],
      bundle: true,
      format: "esm",
      sourcemap: true,
      outfile: "disjunctus/dist/module.js",
      logLevel: "info",
    }),
    esbuild.context({
      entryPoints: ["src/styles/index.css"],
      bundle: true,
      outfile: "disjunctus/styles/disjunctus.css",
      logLevel: "info",
    }),
  ]);

  let shuttingDown = false;
  /**
   * Stops both esbuild watch contexts and exits cleanly.
   *
   * @returns {Promise<void>}
   */
  async function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    await Promise.all([jsCtx.dispose(), cssCtx.dispose()]);
    process.exit(0);
  }

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  await Promise.all([jsCtx.watch(), cssCtx.watch()]);
  console.log("[disjunctus] Watching src/module.ts and src/styles/*.css...");
}

await startWatch();
