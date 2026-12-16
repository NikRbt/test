import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const clientRoot = fileURLToPath(new URL("./client/", import.meta.url));

export default defineConfig({
  root: clientRoot,
  base: "/",
  publicDir: resolve(clientRoot, "assets"),
  build: {
    outDir: resolve(clientRoot, "dist"),
    emptyOutDir: true
  }
});
