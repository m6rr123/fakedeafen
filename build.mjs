import { build } from "esbuild";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";

const pkg = JSON.parse(await readFile("package.json", "utf8"));
const outDir = "dist";

const result = await build({
  entryPoints: ["src/index.ts"],
  bundle: true,
  write: false,
  minify: true,
  format: "cjs",
  // hermes has no native class support and patchy ES2020+; lowering keeps the eval'd source safe
  target: "es2019",
  jsxFactory: "React.createElement",
  jsxFragment: "React.Fragment",
  external: ["@vendetta", "@vendetta/*", "react"],
  logLevel: "info",
});

// The loader evals `vendetta=>{return ${js}}`, so the bundle must be a single
// expression. The require shim maps "@vendetta/metro/common" -> vendetta.metro.common.
const code = result.outputFiles[0].text;
const wrapped =
  "(()=>{" +
  "const module={exports:{}};" +
  "const require=id=>{" +
  'if(id==="react")return window.React;' +
  'if(id==="@vendetta")return vendetta;' +
  'if(id.indexOf("@vendetta/")===0)return id.slice(10).split("/").reduce((o,k)=>o==null?o:o[k],vendetta);' +
  'throw new Error("fakedeafen: unresolved import "+id)' +
  "};" +
  "(function(module,exports,require){" + code + "\n})(module,module.exports,require);" +
  "return module.exports" +
  "})()";

const manifest = {
  name: pkg.name,
  description: pkg.description,
  authors: [{ name: pkg.author }],
  main: "index.js",
  // the loader only re-downloads index.js when this changes: a cache key, not a signature
  hash: createHash("sha256").update(wrapped).digest("hex"),
  vendetta: {},
};

await mkdir(outDir, { recursive: true });
await writeFile(`${outDir}/index.js`, wrapped);
await writeFile(`${outDir}/manifest.json`, JSON.stringify(manifest, null, 2));
console.log(`built ${outDir}/index.js (${wrapped.length} bytes), hash ${manifest.hash}`);
