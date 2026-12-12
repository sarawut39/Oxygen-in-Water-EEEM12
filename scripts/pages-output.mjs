import { writeFile } from "node:fs/promises";
import { join } from "node:path";

const outDir = "dist";

await writeFile(join(outDir, ".nojekyll"), "");
await writeFile(join(outDir, "404.html"), `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Page not found | EEEM12</title><main><h1>Page not found</h1>
<p><a href="/Oxygen-in-Water-EEEM12/">Return to Oxygen in Water</a></p></main></html>
`);
