const typescript = { testEnvironment: "node", transform: { "^.+\\.ts$": "ts-jest" } };

export default {
  projects: [
    {
      ...typescript,
      displayName: "layers",
      roots: ["<rootDir>/src"],
      testMatch: ["**/tests/**/*.test.ts"],
    },
    {
      ...typescript,
      displayName: "integration",
      roots: ["<rootDir>/test/integration"],
      testMatch: ["**/*.test.ts"],
      // These tests talk to the built service, so it is built once before they run.
      globalSetup: "<rootDir>/test/integration/support/build.ts",
    },
  ],
};
