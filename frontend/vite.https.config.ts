import { defineConfig, mergeConfig } from "vite";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import base from "./vite.config";

const tlsDir = join(homedir(), ".config", "cybros", "tls");

export default mergeConfig(
  base,
  defineConfig({
    server: {
      host: "192.168.10.254",
      port: 8100,
      strictPort: true,

      https: {
        key: readFileSync(join(tlsDir, "cybros-server.key")),
        cert: readFileSync(join(tlsDir, "cybros-server.crt")),
      },

      proxy: {
        "/api": {
          target: "http://127.0.0.1:8101",
          changeOrigin: true,
          rewrite: (path: string) => path.replace(/^\/api/, ""),
        },
      },
    },
  })
);
