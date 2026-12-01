import path from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return
          if (/[\\/](react|react-dom|scheduler)[\\/]/.test(id)) return "react"
          if (id.includes("@radix-ui")) return "radix"
          if (id.includes("lucide-react")) return "icons"
          return "vendor"
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:18090",
        changeOrigin: true,
      },
    },
  },
})
