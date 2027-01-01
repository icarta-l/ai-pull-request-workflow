import { Registry } from "prom-client";
import * as infrastructure from "./infrastructure";
import { buildRouter } from "./router";
import { osvApiUrl, SettingError, verdictList, wholeNumber } from "./settings";
import * as verdictComparisonSchedule from "./vulnerability-checking/verdict-comparison/schedule";

interface Settings {
  port: number;
  osvApiUrl: string;
  scanTimeLimitInMilliseconds: number;
  verdictCheckIntervalInMilliseconds: number;
  verdictList: string;
}

/** Every environment variable is read here, and nowhere else. A setting left empty takes its default. */
function settingsFrom(environment: NodeJS.ProcessEnv): Settings {
  return {
    port: wholeNumber(environment, "PORT", 3000, 0, 65535),
    osvApiUrl: osvApiUrl(environment),
    scanTimeLimitInMilliseconds: wholeNumber(environment, "SCAN_TIME_LIMIT_MS", 30_000, 1, 600_000),
    verdictCheckIntervalInMilliseconds: wholeNumber(environment, "VERDICT_CHECK_INTERVAL_MS", 300_000, 1, 86_400_000),
    verdictList: verdictList(environment),
  };
}

function main(): void {
  const logger = console;

  let settings: Settings;
  try {
    settings = settingsFrom(process.env);
  } catch (error) {
    if (!(error instanceof SettingError)) throw error;
    logger.error(JSON.stringify({ event: "not-started", setting: error.setting, problem: error.message }));
    process.exitCode = 1;
    return;
  }

  // Built once for the whole process. Building it makes no call: the service starts while OSV.dev cannot be reached.
  const osvClient = infrastructure.newOsvClient(settings.osvApiUrl);
  const metrics = new Registry();

  const server = buildRouter(osvClient, metrics, settings.scanTimeLimitInMilliseconds, logger).listen(settings.port);

  let stopSchedule = (): void => {};

  server.once("listening", () => {
    const listening = server.address();
    const port = typeof listening === "object" && listening !== null ? listening.port : settings.port;
    logger.info(
      JSON.stringify({ event: "listening", port, osvApiUrl: settings.osvApiUrl, scanTimeLimitInMilliseconds: settings.scanTimeLimitInMilliseconds }),
    );
    stopSchedule = verdictComparisonSchedule.startSchedule(
      osvClient,
      metrics,
      settings.verdictList,
      settings.verdictCheckIntervalInMilliseconds,
      logger,
    );
  });

  server.once("error", (error) => {
    logger.error(JSON.stringify({ event: "not-started", problem: error.message }));
    process.exitCode = 1;
  });

  const stop = (): void => {
    logger.info(JSON.stringify({ event: "stopping" }));
    stopSchedule();
    // The requests under way finish, within the limit a scan has anyway.
    server.close();
    setTimeout(() => server.closeAllConnections(), settings.scanTimeLimitInMilliseconds).unref();
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}

main();
