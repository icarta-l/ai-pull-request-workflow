import express, { Express } from "express";
import { Registry } from "prom-client";
import * as infrastructure from "./infrastructure";
import * as lockfileScanRouter from "./vulnerability-checking/lockfile-scan/router";

type Logger = Pick<Console, "info" | "error">;

/** The root router: it hands the router of the HTTP library to each feature, with what that feature needs. */
export function buildRouter(
  osvClient: infrastructure.OsvClient,
  metrics: Registry,
  scanTimeLimitInMilliseconds: number,
  logger: Logger,
): Express {
  const router = express();
  router.disable("x-powered-by");

  lockfileScanRouter.addRoutes(router, osvClient, scanTimeLimitInMilliseconds, logger);

  // What Prometheus reads. It belongs to no feature: each one writes its own metrics in the registry.
  router.get("/metrics", async (_request, response) => {
    response.set("content-type", metrics.contentType).send(await metrics.metrics());
  });

  return router;
}
