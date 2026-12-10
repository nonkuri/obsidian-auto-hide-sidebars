import { context } from "esbuild";

const production = process.argv[2] === "production";
const build = await context({
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: ["obsidian"],
  format: "cjs",
  platform: "browser",
  target: "es2022",
  treeShaking: true,
  sourcemap: production ? false : "inline",
  outfile: "main.js",
});

if (production) {
  try {
    await build.rebuild();
  } finally {
    await build.dispose();
  }
} else {
  await build.watch();
}
