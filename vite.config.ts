import { defineConfig } from "vite";
export default defineConfig({
  root: "apps/motion-logger",
  build: {
    outDir: "../../dist",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        logger: "apps/motion-logger/index.html",
        tennis: "apps/motion-logger/tennis/index.html",
        tennisReport: "apps/motion-logger/tennis/report/index.html",
      },
    },
  },
  server: { host: "127.0.0.1" },
});
