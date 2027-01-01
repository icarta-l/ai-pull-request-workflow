import * as infrastructure from "./infrastructure";
import { osvApiUrl, SettingError, verdictList } from "./settings";
import * as verdictComparisonCommand from "./vulnerability-checking/verdict-comparison/command";

// The program `npm run check:verdicts` runs.

const couldNotRun = 2;

async function main(): Promise<void> {
  const logger = console;
  // Until the command has answered, any way this program ends means that nothing was checked.
  // Node's own code for a crash is 1, which here would read as a disagreement.
  process.exitCode = couldNotRun;
  try {
    const list = verdictList(process.env);
    const osvClient = infrastructure.newOsvClient(osvApiUrl(process.env));
    process.exitCode = await verdictComparisonCommand.runCommand(osvClient, list, logger);
  } catch (error) {
    const problem = error instanceof Error ? error.message : String(error);
    logger.error(error instanceof SettingError ? `${error.setting}: ${problem}` : problem);
  }
}

void main();
