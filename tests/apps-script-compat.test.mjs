import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Script } from "node:vm";
import ts from "typescript";

const scriptFolder = new URL("../google-apps-script/", import.meta.url);
const appScriptFiles = ["Code.gs", "Commands.gs"];
const unavailableCalls = new Set([
  "setTimeout", "setInterval", "clearTimeout", "clearInterval", "fetch", "atob", "btoa",
  "ReadableStream", "WritableStream", "TextEncoder", "TextDecoder", "FormData", "File", "Blob",
  "URL", "URLSearchParams", "DOMException", "SubtleCrypto", "require",
]);

function checkAppsScript(source, file) {
  new Script(source, { filename: file });
  const ast = ts.createSourceFile(`${file}.js`, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const transpile = (target) => ts.transpileModule(source, {
    fileName: `${file}.js`, compilerOptions: { target, module: ts.ModuleKind.None, removeComments: true },
  }).outputText;
  assert.equal(transpile(ts.ScriptTarget.ES2019) === transpile(ts.ScriptTarget.ESNext), true,
    `${file} needs a downlevel transform for the ES2019 source compatibility check`);

  const visit = (node) => {
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const callee = node.expression;
      if (ts.isIdentifier(callee) && unavailableCalls.has(callee.text)) {
        const line = ast.getLineAndCharacterOfPosition(callee.getStart(ast)).line + 1;
        assert.fail(`${file}:${line} calls ${callee.text}, which is unavailable in Apps Script`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
}

test("both Apps Script server files parse as globals without requiring post-ES2019 transforms", () => {
  const manifest = JSON.parse(readFileSync(new URL("appsscript.json", scriptFolder), "utf8"));
  assert.equal(manifest.runtimeVersion, "V8");
  const sources = appScriptFiles.map((file) => {
    const source = readFileSync(new URL(file, scriptFolder), "utf8");
    checkAppsScript(source, file);
    return source;
  });
  new Script(sources.join("\n"), { filename: appScriptFiles.join("+") });
});

test("Apps Script compatibility check catches logical assignment and unavailable host APIs", () => {
  assert.throws(() => checkAppsScript("let changed = false; changed ||= true;", "fixture.gs"), /downlevel transform/);
  assert.throws(() => checkAppsScript("function run() { return new URL('https://test.invalid'); }", "fixture.gs"),
    /calls URL.*unavailable in Apps Script/);
});
