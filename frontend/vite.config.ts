import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
export default defineConfig({
  plugins: [react(), tailwind()],
  server: {
    host: "127.0.0.1",
    cors: false,
    proxy: {
      "/api": "http://127.0.0.1:8080",
      "/swagger-ui": "http://127.0.0.1:8080",
      "/v3": "http://127.0.0.1:8080",
    },
  },
});
