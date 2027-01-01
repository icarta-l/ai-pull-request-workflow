import { execFileSync } from "node:child_process";
import path from "node:path";

/** Builds the service into dist/, so the tests start the program a deployment would start. */
export default function build(): void {
  const root = path.resolve(__dirname, "../../..");
  execFileSync(process.execPath, [require.resolve("typescript/bin/tsc"), "-p", "tsconfig.build.json"], { cwd: root, stdio: "inherit" });
}
