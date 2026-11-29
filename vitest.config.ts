// Tests run inside workerd via @cloudflare/vitest-plugin (the renamed
// @cloudflare/vitest-pool-workers; the old package is deprecated). Docs:
// https://developers.cloudflare.com/workers/testing/vitest-integration/
// Bindings come from wrangler.jsonc; the extras below are test-only.
import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  const migrations = await readD1Migrations(path.join(import.meta.dirname, "migrations"));
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            DISCORD_BOT_TOKEN: "test-token",
            DISCORD_APPLICATION_ID: "test-app",
          },
        },
      }),
    ],
    test: {
      setupFiles: ["./test/setup.ts"],
    },
  };
});
