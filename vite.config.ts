import { defineConfig } from "vite";

export default defineConfig({
  base: "/Oxygen-in-Water-EEEM12/",
  envDir: false,
  // MQTT packet debugging can log CONNECT fields when enabled through browser storage.
  define: { localStorage: "undefined", "process.env.DEBUG": "undefined" },
  build: { sourcemap: false },
});
