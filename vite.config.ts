import { resolve } from "node:path";
import { defineConfig } from "vite";

const webRoot = resolve(import.meta.dirname, "src/web");

export default defineConfig({
  root: webRoot,
  appType: "mpa",
  publicDir: false,
  build: {
    outDir: resolve(import.meta.dirname, "dist/web"),
    emptyOutDir: true,
    target: "es2023",
    rollupOptions: {
      input: {
        index: resolve(webRoot, "index.html"),
        stage: resolve(webRoot, "stage/index.html"),
        control: resolve(webRoot, "control/index.html"),
      },
    },
  },
});
