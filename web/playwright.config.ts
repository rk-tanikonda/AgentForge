import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir:"./tests",
  testMatch:"**/*.spec.ts",
  fullyParallel:false,
  workers:1,
  timeout:45_000,
  reporter:[["list"],["html",{open:"never"}]],
  use:{
    ...devices["Desktop Chrome"],
    viewport:{width:1440,height:1000},
    baseURL:process.env.FORGE_E2E_URL??"http://127.0.0.1:8080",
    channel:process.env.FORGE_E2E_CHROME==="1"?"chrome":undefined,
    trace:"retain-on-failure"
  },
});
