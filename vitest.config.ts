import swc from "unplugin-swc"
import { defineConfig } from "vitest/config"
import tsConfigPaths from "vitest-tsconfig-paths"

export default defineConfig({
  test: {
    setupFiles: ["test/unit/setup.ts"],
    include: ["test/unit/**/*.spec.ts"],
    root: "./",
  },
  envDir: "./test", // never read the real .env (secrets, may be unreadable)
  plugins: [tsConfigPaths(), swc.vite({ module: { type: "es6" } })],
})
