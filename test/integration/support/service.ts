import { spawn } from "node:child_process";
import path from "node:path";

const serviceProgram = path.resolve(__dirname, "../../../dist/delivery/main.js");
const checkVerdictsProgram = path.resolve(__dirname, "../../../dist/delivery/check-verdicts.js");

// The service compares verdicts as soon as it starts. With an empty list it asks OSV nothing,
// so a test that is not about the comparison sees only its own queries, and none reaches the real OSV.dev.
const nothingToCompare = path.resolve(__dirname, "../../fixtures/lists/empty.json");

export interface Service {
  url: string;
  /** Everything the service has written so far. */
  log(): string;
  stop(): Promise<void>;
}

/** Starts the built service as a process of its own, on a free port, with these settings in its environment. */
export function startService(settings: Record<string, string>): Promise<Service> {
  const service = run(serviceProgram, { PORT: "0", VERDICT_LIST_FILE: nothingToCompare, ...settings });

  return new Promise<Service>((resolve, reject) => {
    service.child.once("exit", (code) => reject(new Error(`the service stopped with code ${code} before listening:\n${service.log()}`)));
    service.child.stdout.on("data", () => {
      const port = /"event":"listening","port":(\d+)/.exec(service.log())?.[1];
      if (port === undefined) return;
      resolve({
        url: `http://127.0.0.1:${port}`,
        log: service.log,
        stop: () =>
          new Promise<void>((stopped) => {
            service.child.once("exit", () => stopped());
            service.child.kill("SIGTERM");
          }),
      });
    });
  });
}

/** Runs the service with settings it is expected to refuse, and reports how it ended. */
export async function runServiceThatDoesNotStart(settings: Record<string, string>): Promise<{ exitCode: number | null; log: string }> {
  const ended = await untilItEnds(run(serviceProgram, { PORT: "0", VERDICT_LIST_FILE: nothingToCompare, ...settings }));
  return { exitCode: ended.exitCode, log: ended.log };
}

/** Runs the program behind `npm run check:verdicts`, and reports what it printed and how it ended. */
export function runCheckVerdicts(settings: Record<string, string>): Promise<Ended> {
  return untilItEnds(run(checkVerdictsProgram, settings));
}

export interface Ended {
  exitCode: number | null;
  /** What it wrote to the standard output. */
  output: string;
  /** Everything it wrote. */
  log: string;
}

function untilItEnds(started: ReturnType<typeof run>): Promise<Ended> {
  return new Promise((resolve, reject) => {
    const tooLong = setTimeout(() => {
      started.child.kill("SIGKILL");
      reject(new Error(`the program was expected to end, and it is still running:\n${started.log()}`));
    }, 5000);
    // "close" comes after everything written has been received, "exit" may come before.
    started.child.once("close", (exitCode) => {
      clearTimeout(tooLong);
      resolve({ exitCode, output: started.output(), log: started.log() });
    });
  });
}

function run(program: string, settings: Record<string, string>) {
  // Only what is given here reaches the service: nothing of the environment the tests run in.
  const child = spawn(process.execPath, [program], { env: settings, stdio: ["ignore", "pipe", "pipe"] });
  let written = "";
  let output = "";
  child.stdout.on("data", (chunk) => {
    written += chunk;
    output += chunk;
  });
  child.stderr.on("data", (chunk) => (written += chunk));
  return { child, log: () => written, output: () => output };
}
