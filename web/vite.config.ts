import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// base "./" supaya hasil build bisa di-hosting di subpath (mis. GitHub Pages).
export default defineConfig({
  base: "./",
  plugins: [react()],
});
