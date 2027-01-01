import fs from "node:fs";

// How a setting is read, for every program of this folder. Which settings there are is up to each program.

/** A setting the program cannot run with. */
export class SettingError extends Error {
  constructor(
    readonly setting: string,
    problem: string,
  ) {
    super(problem);
  }
}

/** A setting left empty takes its default. */
export function wholeNumber(environment: NodeJS.ProcessEnv, setting: string, byDefault: number, smallest: number, largest: number): number {
  const given = environment[setting];
  if (given === undefined || given === "") return byDefault;
  const value = Number(given);
  if (!/^\d+$/.test(given) || value < smallest || value > largest) {
    throw new SettingError(setting, `must be a whole number from ${smallest} to ${largest}`);
  }
  return value;
}

/** Where OSV.dev is. */
export function osvApiUrl(environment: NodeJS.ProcessEnv): string {
  const setting = "OSV_API_URL";
  const given = environment[setting];
  if (given === undefined || given === "") return "https://api.osv.dev";
  if (!URL.canParse(given) || !["http:", "https:"].includes(new URL(given).protocol)) {
    throw new SettingError(setting, "must be an http or https address");
  }
  return given;
}

/** The content of the file with the package versions whose verdicts are compared. What it says is not judged here. */
export function verdictList(environment: NodeJS.ProcessEnv): string {
  const setting = "VERDICT_LIST_FILE";
  const file = environment[setting] || "canary/packages.json";
  try {
    return fs.readFileSync(file, "utf8");
  } catch (error) {
    throw new SettingError(setting, `the file cannot be read: ${error instanceof Error ? error.message : String(error)}`);
  }
}
