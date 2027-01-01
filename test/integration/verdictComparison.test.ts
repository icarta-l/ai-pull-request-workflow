import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { OsvStandIn } from "./support/osvStandIn";
import { runCheckVerdicts, Service, startService } from "./support/service";

jest.setTimeout(30_000);

const advisory = JSON.stringify({ vulns: [{ id: "X-1" }] });
const outage = "http://127.0.0.1:9";

let folder: string;
let osv: OsvStandIn;

beforeAll(async () => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "lock-verdict-"));
  osv = await OsvStandIn.start();
});

afterAll(async () => {
  await osv?.stop();
  fs.rmSync(folder, { recursive: true, force: true });
});

beforeEach(() => {
  osv.reset();
});

/** Writes a list of packages to compare, each as "name@version", and returns its path. */
function listOf(...packages: string[]): string {
  const file = path.join(folder, `${packages.join("_") || "none"}.json`);
  const entries = packages.map((one) => ({ name: one.slice(0, one.lastIndexOf("@")), version: one.slice(one.lastIndexOf("@") + 1) }));
  fs.writeFileSync(file, JSON.stringify(entries));
  return file;
}

// OSV.dev's answers to these, with and without the version, are saved in test/fixtures/osv/.
const saved = () => listOf("lodash@4.17.11", "lodash@4.17.21", "minimist@1.2.0", "minimist@1.2.8");

describe("npm run check:verdicts", () => {
  const check = (list: string, settings: Record<string, string> = {}) =>
    runCheckVerdicts({ OSV_API_URL: osv.url, VERDICT_LIST_FILE: list, ...settings });

  test("exits with 0 when every verdict agrees with the one OSV gives", async () => {
    const ended = await check(saved());

    expect(ended.output).toBe("4 compared, 0 disagreements, 0 not compared\n");
    expect(ended.exitCode).toBe(0);
  });

  test("asks OSV for the advisories once for each name, and for its verdict on each version", async () => {
    await check(saved());

    expect(osv.queries.map((query) => `${query.ecosystem} ${query.name} ${query.version ?? "-"}`).sort()).toEqual([
      "npm lodash -",
      "npm lodash 4.17.11",
      "npm lodash 4.17.21",
      "npm minimist -",
      "npm minimist 1.2.0",
      "npm minimist 1.2.8",
    ]);
  });

  test("exits with 1 when a verdict differs, and prints it", async () => {
    osv.answersWith("minimist@1.2.8", 200, advisory);

    const ended = await check(saved());

    expect(ended.output).toBe("DISAGREEMENT minimist@1.2.8: OSV says vulnerable, we say clear\n4 compared, 1 disagreements, 0 not compared\n");
    expect(ended.exitCode).toBe(1);
  });

  test("an advisory we cannot read is a disagreement: a scan would answer unknown where OSV knows", async () => {
    osv.answersWith("minimist", 200, JSON.stringify({ vulns: [{ id: "X-1", affected: "everything" }] }));

    const ended = await check(listOf("minimist@1.2.8"));

    expect(ended.output).toContain("DISAGREEMENT minimist@1.2.8: OSV says clear, we say unknown");
    expect(ended.exitCode).toBe(1);
  });

  test("follows the pages of OSV's verdict, even when the first one is empty", async () => {
    osv.answersWith("minimist@1.2.8", 200, JSON.stringify({ vulns: [], next_page_token: "page-2" }));
    osv.answersWith("minimist@1.2.8", 200, advisory, 2);

    const ended = await check(listOf("minimist@1.2.8"));

    expect(ended.output).toContain("DISAGREEMENT minimist@1.2.8: OSV says vulnerable");
    expect(ended.exitCode).toBe(1);
  });

  test.each([
    ["the advisories fail", "minimist", 500, "{}"],
    ["the verdict fails", "minimist@1.2.8", 500, "{}"],
    ["the verdict is not JSON", "minimist@1.2.8", 200, "<html></html>"],
    ["the verdict is not in the expected shape", "minimist@1.2.8", 200, '{"vulns":{}}'],
  ])("exits with 2 when %s, and prints what was not compared", async (_, subject, status, body) => {
    osv.answersWith(subject, status, body);

    const ended = await check(listOf("minimist@1.2.8", "lodash@4.17.21"));

    expect(ended.output).toContain("NOT COMPARED minimist@1.2.8: ");
    expect(ended.output).toContain("1 compared, 0 disagreements, 1 not compared");
    expect(ended.exitCode).toBe(2);
  });

  test("exits with 2 when a later page of the advisories fails", async () => {
    osv.answersInPagesOf(3);
    osv.failsFor("lodash", 2);

    expect((await check(listOf("lodash@4.17.11"))).exitCode).toBe(2);
  });

  test("exits with 2 when OSV cannot be reached", async () => {
    const ended = await check(saved(), { OSV_API_URL: outage });

    expect(ended.output).toContain("0 compared, 0 disagreements, 4 not compared");
    expect(ended.exitCode).toBe(2);
  });

  test("exits with 2 when the list is empty or is not a list, and says so", async () => {
    const broken = path.join(folder, "broken.json");
    fs.writeFileSync(broken, "not a list");

    const empty = await check(listOf());
    const unreadable = await check(broken);

    expect([empty.exitCode, unreadable.exitCode]).toEqual([2, 2]);
    expect(empty.log).toContain("packages is empty");
    expect(unreadable.log).toContain("packages is unreadable");
  });

  test.each([
    ["OSV_API_URL", "not an address"],
    ["VERDICT_LIST_FILE", "no/such/file.json"],
  ])("exits with 2 when %s is wrong, and says which setting it is", async (name, value) => {
    const ended = await check(saved(), { [name]: value });

    expect(ended.exitCode).toBe(2);
    expect(ended.log).toContain(name);
    expect(ended.output).toBe("");
  });
});

describe("the comparison the service runs on a timer", () => {
  let service: Service | undefined;

  afterEach(async () => {
    await service?.stop();
    service = undefined;
  });

  const start = async (list: string, interval = 100) =>
    (service = await startService({ OSV_API_URL: osv.url, VERDICT_LIST_FILE: list, VERDICT_CHECK_INTERVAL_MS: String(interval) }));

  const metrics = async () => (await request(service!.url).get("/metrics")).text;
  const lastSuccess = (text: string) => Number(/^verdict_check_last_success_timestamp_seconds (\d+)$/m.exec(text)?.[1]);
  const mismatches = (text: string) => text.split("\n").filter((line) => line.startsWith("verdict_mismatch"));
  const pause = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

  /** Reads the metrics until they satisfy the condition, and fails with the last ones when they never do. */
  async function metricsWhen(condition: (text: string) => boolean): Promise<string> {
    let text = "";
    for (const end = Date.now() + 5000; Date.now() < end; await pause(25)) {
      text = await metrics();
      if (condition(text)) return text;
    }
    throw new Error(`the metrics never became what was expected:\n${text}\n${service!.log()}`);
  }

  test("runs as soon as the service starts, and writes when it last succeeded", async () => {
    const before = Math.floor(Date.now() / 1000);
    await start(saved(), 60_000);

    const text = await metricsWhen((now) => lastSuccess(now) > 0);

    expect(lastSuccess(text)).toBeGreaterThanOrEqual(before);
    expect(lastSuccess(text)).toBeLessThanOrEqual(Date.now() / 1000);
    expect(mismatches(text)).toEqual([]);
    expect((await request(service!.url).get("/metrics")).headers["content-type"]).toContain("text/plain");
  });

  test("a disagreement is exposed while it lasts, and removed once it is gone", async () => {
    osv.answersWith("minimist@1.2.8", 200, advisory);
    await start(saved());

    const text = await metricsWhen((now) => mismatches(now).length > 0);
    expect(mismatches(text)).toEqual(['verdict_mismatch{package="minimist",version="1.2.8",expected="vulnerable",actual="clear"} 1']);

    osv.reset();
    await metricsWhen((now) => mismatches(now).length === 0 && lastSuccess(now) > 0);
  });

  test("while OSV fails, the time of the last success stands still and a known disagreement stays", async () => {
    osv.answersWith("minimist@1.2.8", 200, advisory);
    await start(saved());
    await metricsWhen((now) => mismatches(now).length > 0);

    osv.failsFor("lodash");
    await pause(300); // The run under way when OSV started to fail may still succeed.
    const before = await metrics();
    osv.queries = [];
    await pause(1500);

    expect(osv.queries.length).toBeGreaterThan(0);
    expect(await metrics()).toBe(before);
    expect(mismatches(before)).toHaveLength(1);
    expect(service!.log()).toContain("not compared lodash@4.17.11");
  });

  test("a run does not start while the one before is still going", async () => {
    osv.answersAfter(400);
    await start(listOf("minimist@1.2.8"), 50);

    await metricsWhen((now) => lastSuccess(now) > 0);

    expect(osv.mostAtOnce).toBe(2); // One question for the advisories and one for the verdict.
  });

  test("the service stops without waiting for a run under way", async () => {
    osv.answersAfter(4000);
    const stopping = await start(listOf("minimist@1.2.8"));
    service = undefined;
    while (osv.queries.length === 0) await pause(10);

    const started = Date.now();
    await stopping.stop();

    expect(Date.now() - started).toBeLessThan(2000);
    expect(stopping.log()).not.toContain("not compared");
  });
});
