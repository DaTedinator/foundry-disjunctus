import { existsSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import esbuild from "esbuild";

const tmpBundle = path.resolve("tests/.tmp-test-bundle.cjs");

try {
  await esbuild.build({
    entryPoints: ["tests/disjunctus.test.ts"],
    bundle: true,
    platform: "node",
    format: "cjs",
    external: ["esbuild"],
    outfile: tmpBundle,
    sourcemap: false,
  });

  const res = spawnSync(process.execPath, ["--test", tmpBundle], {
    stdio: "inherit",
    env: process.env,
  });
  process.exitCode = res.status ?? 1;
} finally {
  if (existsSync(tmpBundle)) {
    rmSync(tmpBundle, { force: true });
  }
}
