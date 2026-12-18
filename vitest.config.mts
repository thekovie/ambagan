import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts", "src/**/*.test.ts"],
    // These drive a live dev server; tests/contract/run.sh starts one and sets CONTRACT_BASE.
    exclude: process.env.CONTRACT_BASE ? [...configDefaults.exclude] : [...configDefaults.exclude, "tests/contract/{http,ui}.contract.test.ts"],
    coverage: { provider: "v8", include: ["src/server/**", "src/lib/**", "src/env.ts"] },
  },
});
