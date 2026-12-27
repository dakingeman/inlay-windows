import { defineConfig } from "vite";
export default defineConfig({
  base: "./",
  build: {
    outDir: "dist", emptyOutDir: true, assetsInlineLimit: 0,
    // Two pages: the keyboard and Settings (each window loads only its own).
    rollupOptions: { input: { index: "index.html", settings: "settings.html" } },
  },
});
