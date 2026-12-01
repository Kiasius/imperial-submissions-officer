import { build } from "esbuild";
import path from "node:path";
import { mkdir } from "node:fs/promises";

const outdir = path.resolve("desktop-dist/main");
await mkdir(outdir, { recursive: true });

const isRelease = process.env.RELEASE_BUILD === "1" || process.env.NODE_ENV === "production";

const shared = {
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  sourcemap: !isRelease,
  external: ["electron", "better-sqlite3"],
  alias: { "cloudflare:workers": path.resolve("desktop/cloudflare-workers-shim.ts") },
  logLevel: "info",
};

await build({ ...shared, entryPoints: ["desktop/main/main.ts"], outfile: path.join(outdir, "main.cjs") });
await build({ ...shared, entryPoints: ["desktop/main/preload.ts"], outfile: path.join(outdir, "preload.cjs") });
