import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

export function buildNativeCommandSil(compiler, include) {
  if (!compiler || !include) throw new Error("Supply G++ and the ArduinoJson src directory");
  const temporaryRoot = realpathSync(tmpdir());
  const build = realpathSync(mkdtempSync(join(temporaryRoot, "eeem12-sil-")));
  const exe = join(build, process.platform === "win32" ? "command-sil.exe" : "command-sil");
  const remove = () => {
    if (dirname(build) !== temporaryRoot || !basename(build).startsWith("eeem12-sil-")) {
      throw new Error("Unexpected Native SIL scratch directory");
    }
    rmSync(build, { recursive: true, force: true });
  };
  const run = (file, args, input) => spawnSync(file, args, { cwd: root, input, encoding: "utf8", timeout: 60000,
    env: { ...process.env, PATH: `${dirname(compiler)}${delimiter}${process.env.PATH}` } });
  const result = run(compiler, ["-std=c++17", "-Wall", "-Wextra", "-Werror", "-I", include, "-I", "firmware/tests", "-I", "firmware",
    "firmware/Eeem12ControllerBridge.cpp", "firmware/Eeem12CommandWire.cpp", "firmware/tests/command-sil.cpp", "-o", exe]);
  if (result.error || result.status !== 0) {
    remove();
    throw new Error(result.error?.message ?? result.stderr ?? "Native SIL compilation failed");
  }
  return {
    exchange(data) {
      const wire = run(exe, [], JSON.stringify(data));
      if (wire.error || wire.status !== 0) throw new Error("Native SIL exchange failed");
      return JSON.parse(wire.stdout);
    },
    close: remove,
  };
}
