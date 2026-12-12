import swc from "unplugin-swc"
import { defineConfig } from "vitest/config"
import tsConfigPaths from "vitest-tsconfig-paths"

export default defineConfig({
  test: {
    setupFiles: ["test/unit/setup.ts"],
    include: ["test/unit/**/*.spec.ts"],
    root: "./",
  },
  plugins: [tsConfigPaths(), swc.vite({ module: { type: "es6" } })],
})
