import { execFileSync } from "node:child_process";
import { lstat, readdir, readFile } from "node:fs/promises";
import { extname, join } from "node:path";

const googleTestEvidence = "archive/google-command-sil-20261213T162234241Z.log";
const sourceRoots = [
  ".github", ".gitignore", "google-apps-script", "public", "scripts", "src", "tests",
  "index.html", "package.json", "package-lock.json", "tsconfig.json", "vite.config.ts",
  "firmware", "GITHUB_PAGES_INSTALLATION.md", "GOOGLE_SHEETS_INSTALLATION.md",
  "HTTPS_API_CONTRACT.md", "https-contract-v1.json", "HTTPS_INSTALLATION.md", "WEB_FINAL_VERIFICATION.md",
  "HTTPS_COMMAND_CONTRACT.md", "https-command-contract-v1.json", "FINAL_VERIFICATION.md",
  "FINAL_RELEASE_REPORT.md", googleTestEvidence,
];
const sourceFiles = /^(?:\.(?:github\/workflows\/pages\.yml|gitignore)|google-apps-script\/(?:Code\.gs|Commands\.gs|PasswordKdf\.gs|appsscript\.json)|public\/config\.json|scripts\/[a-z-]+\.(?:mjs|ps1)|src\/[a-z-]+\.(?:ts|css)|tests\/[a-z0-9.-]+\.(?:mjs|gs)|firmware\/[a-z0-9/_.-]+\.(?:cpp|h|ini|md)|index\.html|package(?:-lock)?\.json|https-(?:command-)?contract-v1\.json|tsconfig\.json|vite\.config\.ts|(?:HTTPS_API_CONTRACT|HTTPS_COMMAND_CONTRACT|HTTPS_INSTALLATION|GITHUB_PAGES_INSTALLATION|GOOGLE_SHEETS_INSTALLATION|WEB_FINAL_VERIFICATION|FINAL_VERIFICATION|FINAL_RELEASE_REPORT)\.md)$/i;
const outputFiles = /^dist\/(?:index\.html|404\.html|config\.json|\.nojekyll|assets\/[\w-]+\.(?:js|css))$/;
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

function validateConfig(data) {
  const keys = ["appsScriptUrl", "deviceId"];
  if (Object.keys(data).sort().join() !== keys.join()) throw new Error("Unexpected public config keys");
  if (typeof data.deviceId !== "string" || !/^[A-Za-z0-9_-]{1,80}$/.test(data.deviceId) ||
    typeof data.appsScriptUrl !== "string" || !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(data.appsScriptUrl)) {
    throw new Error("Unexpected public HTTPS configuration");
  }
}

const args = new Set(process.argv.slice(2));
const dist = args.has("--dist");
let paths;
if (dist) paths = await files("dist");
else if (args.has("--tracked")) paths = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
  .split("\0").filter((path) => path && (path === googleTestEvidence || !path.startsWith("archive/")));
else paths = (await Promise.all(sourceRoots.map(files))).flat();

for (const path of paths) {
  const allowed = dist ? outputFiles.test(path) : path === googleTestEvidence || sourceFiles.test(path);
  if (!allowed) {
    throw new Error("Unexpected release path: " + path);
  }
  const entry = await lstat(path);
  if (!entry.isFile() || entry.isSymbolicLink()) throw new Error("Nonregular release file: " + path);
  const content = await readFile(path, "utf8");
  if (path.endsWith("/config.json")) validateConfig(JSON.parse(content));
  for (const [label, pattern] of forbidden) {
    if (pattern.test(content)) throw new Error(`Possible ${label} in ${path}`);
  }
  if (dist && extname(path) === ".js" &&
      /MOCK_EEEM12|AUTHENTICATION_TEST_ONLY|EEEM12_HTTPS_FIXTURE|eeem12_(?:browser|cloud)_test_only|wss:\/\/|hivemq|emqx(?:sl)?\.com|supabase|vercel\.app|command-key/i.test(content)) {
    throw new Error("Found a test fixture, obsolete transport or command route in " + path);
  }
}
console.log(`Release scan passed for ${paths.length} ${dist ? "production" : "source"} files.`);
