// S9-A1 scratchpad build: the repo vite config (configFile) plus an exact-case resolver for
// relative extensionless imports (macOS case-insensitive FS: src/research/NewRun.tsx imports
// ./DataDeclaration, which otherwise resolves to dataDeclaration.ts). Nothing in the repo changes.
// usage: node build_a1.mjs <frontendDir> <outDir>
import { readdirSync, existsSync, statSync } from "node:fs";
import { dirname, resolve, basename, join } from "node:path";
import { pathToFileURL } from "node:url";

const [frontend, outDir] = process.argv.slice(2);
const { build } = await import(pathToFileURL(join(frontend, "node_modules/vite/dist/node/index.js")).href);
const EXTS = [".ts", ".tsx", ".js", ".jsx", ".mjs"];
const exactFile = (p) => { try { return existsSync(p) && statSync(p).isFile() && readdirSync(dirname(p)).includes(basename(p)); } catch { return false; } };
const exactCase = {
  name: "a1-exact-case",
  enforce: "pre",
  resolveId(source, importer) {
    if (!importer || !source.startsWith(".") || /\.[a-z]+$/i.test(basename(source))) return null;
    if (importer.includes("node_modules")) return null;
    const stem = resolve(dirname(importer.split("?")[0]), source);
    for (const ext of EXTS) if (exactFile(stem + ext)) return stem + ext;
    for (const ext of EXTS) { const p = resolve(stem, "index" + ext); if (exactFile(p)) return p; }
    return null;
  },
};
await build({ root: frontend, configFile: join(frontend, "vite.config.ts"), plugins: [exactCase], build: { outDir, emptyOutDir: true }, logLevel: "warn" });
console.log("built", outDir);
