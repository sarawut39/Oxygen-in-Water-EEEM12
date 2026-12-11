import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const remote = process.argv.includes("--remote-control");
const outDir = remote ? "dist-remote-control" : "dist";

if (remote) {
  const configPath = join(outDir, "config.json");
  const config = JSON.parse(await readFile(configPath, "utf8"));
  config.syncEnabled = true;
  config.remoteControlEnabled = true;
  await writeFile(configPath, JSON.stringify(config, null, 2) + "\n");
}

await writeFile(join(outDir, ".nojekyll"), "");
await writeFile(join(outDir, "404.html"), `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Page not found | EEEM12</title><main><h1>Page not found</h1>
<p><a href="/Oxygen-in-Water-EEEM12/">Return to Oxygen in Water</a></p></main></html>
`);
