import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  worker: {
    format: "iife",
  },
  server: {
    port: 1420,
    strictPort: true,
    host: true,
  },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 1800,
  },
});
