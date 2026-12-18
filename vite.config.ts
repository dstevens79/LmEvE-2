/// <reference types="vitest/config" />
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react-swc";
import { defineConfig } from "vite";
import { resolve } from "path";
import { readFileSync } from "node:fs";

const projectRoot = process.env.PROJECT_ROOT || import.meta.dirname;

export default defineConfig({
  plugins: [
    {
      name: "lmeve-server-resources",
      generateBundle() {
        for (const [source, fileName] of [
          ["server/schema/lmeve-schema.sql", "server/schema/lmeve-schema.sql"],
          ["scripts/import-sde.sh", "scripts/import-sde.sh"],
          ["scripts/catalog.py", "scripts/catalog.py"],
          ["scripts/catalog.php", "scripts/catalog.php"],
          ["scripts/export-icons.php", "scripts/export-icons.php"],
        ]) {
          this.emitFile({
            type: "asset",
            fileName,
            source: readFileSync(resolve(projectRoot, source)),
          });
        }
      },
    },
    react(),
    tailwindcss(),
  ],
  resolve: {
    alias: {
      "@": resolve(projectRoot, "src"),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return;
          if (id.includes("@phosphor-icons")) return "icons";
          if (id.includes("recharts") || id.includes("/d3")) return "charts";
          if (id.includes("@radix-ui")) return "radix";
          return "vendor";
        },
      },
    },
    chunkSizeWarningLimit: 900,
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
  },
});
