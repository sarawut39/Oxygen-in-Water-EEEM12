import { execFileSync } from "node:child_process";
import { lstat, readdir, readFile } from "node:fs/promises";
import { extname, join } from "node:path";

const sourceRoots = [
  ".github", ".gitignore", "google-apps-script", "public", "scripts", "src", "tests",
  "index.html", "package.json", "package-lock.json", "tsconfig.json", "vite.config.ts",
  "MQTT_PROTOCOL_V1.md", "GITHUB_PAGES_INSTALLATION.md", "GOOGLE_SHEETS_INSTALLATION.md",
  "WEB_FINAL_TEST_REPORT.md",
];
const sourceFiles = /^(?:\.(?:github\/workflows\/pages\.yml|gitignore)|google-apps-script\/(?:Code\.gs|PasswordKdf\.gs|appsscript\.json)|public\/config\.json|scripts\/[a-z-]+\.mjs|src\/[a-z-]+\.(?:ts|css)|tests\/(?:[a-z0-9.-]+\.mjs|mqtt-interop\/v1\.json)|index\.html|package(?:-lock)?\.json|tsconfig\.json|vite\.config\.ts|(?:MQTT_PROTOCOL_V1|GITHUB_PAGES_INSTALLATION|GOOGLE_SHEETS_INSTALLATION|WEB_FINAL_TEST_REPORT)\.md)$/;
const outputFiles = /^dist(?:-remote-control)?\/(?:index\.html|404\.html|config\.json|\.nojekyll|assets\/[\w-]+\.(?:js|css))$/;
const forbidden = [
  ["private-key material", /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/],
  ["GitHub token", /(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/],
  ["AWS credential", /(?:AKIA|ASIA)[A-Z0-9]{16}/],
  ["Google API key", /AIza[\w-]{35}/],
  ["embedded JWT", /eyJ[A-Za-z\d_-]{12,}\.eyJ[A-Za-z\d_-]{12,}\.[A-Za-z\d_-]{22,}/],
  ["URL userinfo", /(?:https|wss|mqtts):\/\/[^/\s"'@]+:[^/\s"'@]+@/i],
  ["client-side secret variable", /\bVITE_[A-Z_]*(?:SECRET|PASSWORD|TOKEN|ACCESS_CODE|SIGNING_KEY)[A-Z_]*/],
  ["credential literal", /\b(?:password|mqtt_password|website_password_verifier|device_token|access_code|session_token|signing_key|command_signing_key_hex|device_token_hash|access_code_verifier)["']?\s*[:=]\s*["'][^"'\s]{12,}["']/i],
];

async function files(base) {
  const entry = await lstat(base);
  if (entry.isSymbolicLink()) throw new Error("Unexpected symbolic link: " + base);
  if (!entry.isDirectory()) return [base.replaceAll("\\", "/")];
  const children = await readdir(base);
  return (await Promise.all(children.map((child) => files(join(base, child))))).flat();
}

function validateConfig(data, expectedMode) {
  const keys = ["appsScriptUrl", "brokerHost", "deviceId", "mqttWssUrl", "operatorUsername", "remoteControlEnabled", "syncEnabled"];
  if (Object.keys(data).sort().join() !== keys.join()) throw new Error("Unexpected public config keys");
  if (data.operatorUsername && !/^[A-Za-z0-9_@.+-]{1,128}$/.test(data.operatorUsername)) {
    throw new Error("Unexpected public operator username format");
  }
  if (data.remoteControlEnabled !== expectedMode || typeof data.syncEnabled !== "boolean" ||
      (expectedMode && !data.syncEnabled)) {
    throw new Error("Unexpected sync or remote-control flag for this release");
  }
}

const args = new Set(process.argv.slice(2));
const remote = args.has("--dist-remote-control");
const dist = remote || args.has("--dist");
let paths;
if (dist) paths = await files(remote ? "dist-remote-control" : "dist");
else if (args.has("--tracked")) paths = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean);
else paths = (await Promise.all(sourceRoots.map(files))).flat();

for (const path of paths) {
  if (!(dist ? outputFiles : sourceFiles).test(path)) {
    throw new Error("Unexpected release path: " + path);
  }
  const entry = await lstat(path);
  if (!entry.isFile() || entry.isSymbolicLink()) throw new Error("Nonregular release file: " + path);
  const content = await readFile(path, "utf8");
  if (path.endsWith("/config.json")) validateConfig(JSON.parse(content), remote);
  for (const [label, pattern] of forbidden) {
    if (pattern.test(content)) throw new Error(`Possible ${label} in ${path}`);
  }
  if (dist && extname(path) === ".js" && /MOCK_EEEM12|AUTHENTICATION_TEST_ONLY|EEEM12_INTEROP_BOOT_V1|eem12-sim-01/.test(content)) {
    throw new Error("Found a test fixture marker in " + path);
  }
}
console.log(`Release scan passed for ${paths.length} ${dist ? "production" : "source"} files.`);
