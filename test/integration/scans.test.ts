import fs from "node:fs";
import path from "node:path";
import request from "supertest";
import { OsvStandIn } from "./support/osvStandIn";
import { runServiceThatDoesNotStart, Service, startService } from "./support/service";

jest.setTimeout(30_000);

const sampleApp = fs.readFileSync(path.resolve(__dirname, "../fixtures/lockfiles/sample-app.json"), "utf8");

interface Scan {
  checked: number;
  vulnerable: { name: string; version: string; advisories: { id: string; summary: string; fixedIn: string | null }[] }[];
  unknown: { name: string; version: string; reason: string }[];
}

const lockfileOf = (...packages: [name: string, version: string][]) =>
  JSON.stringify({
    name: "generated",
    lockfileVersion: 3,
    packages: Object.fromEntries([["", { name: "generated" }], ...packages.map(([name, version]) => [`node_modules/${name}`, { version }])]),
  });

const scan = (service: Service, lockfile: string) => request(service.url).post("/scans").set("content-type", "application/json").send(lockfile);

const found = (result: Scan) =>
  Object.fromEntries(result.vulnerable.map((one) => [`${one.name}@${one.version}`, one.advisories.map((advisory) => advisory.id).sort()]));

let osv: OsvStandIn;
let service: Service;

beforeAll(async () => {
  osv = await OsvStandIn.start();
  service = await startService({ OSV_API_URL: osv.url });
});

afterAll(async () => {
  await service?.stop();
  await osv?.stop();
});

beforeEach(() => {
  osv.reset();
});

describe("POST /scans", () => {
  // The advisories expected here are the ones OSV.dev itself gave for each version, on the day the responses were saved.
  // The saved answer for lodash also speaks of a RubyGems package, with versions that are not SemVer: it must not get in the way.
  test("reports the packages of a lockfile that have known vulnerabilities", async () => {
    const response = await scan(service, sampleApp);

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toBe("application/json; charset=utf-8");
    const result: Scan = response.body;
    expect(result.checked).toBe(7);
    expect(result.unknown).toEqual([]);
    expect(found(result)).toEqual({
      "ansi-regex@6.2.1": ["MAL-2025-46966"],
      "lodash@4.17.11": expect.arrayContaining([
        "GHSA-29mw-wpgm-hmr9",
        "GHSA-35jh-r3h4-6jhm",
        "GHSA-jf85-cpcp-j695",
        "GHSA-p6mc-m468-83gw",
        "GHSA-r5fr-rjxr-66jc",
        "GHSA-xxjr-mmjv-4gpg",
      ]),
      "lodash@4.17.21": expect.arrayContaining(["GHSA-r5fr-rjxr-66jc", "GHSA-xxjr-mmjv-4gpg"]),
    });
  });

  test("says which version fixes each advisory, when the advisory names one", async () => {
    const result: Scan = (await scan(service, sampleApp)).body;

    const fixes = (name: string, version: string) =>
      Object.fromEntries(result.vulnerable.find((one) => one.name === name && one.version === version)!.advisories.map((one) => [one.id, one.fixedIn]));
    expect(fixes("lodash", "4.17.11")).toMatchObject({
      "GHSA-29mw-wpgm-hmr9": "4.17.21",
      "GHSA-35jh-r3h4-6jhm": "4.17.21",
      "GHSA-jf85-cpcp-j695": "4.17.12",
      "GHSA-p6mc-m468-83gw": "4.17.19",
      "GHSA-r5fr-rjxr-66jc": "4.18.0",
      "GHSA-xxjr-mmjv-4gpg": "4.17.23",
    });
    expect(fixes("ansi-regex", "6.2.1")).toEqual({ "MAL-2025-46966": null });
    expect(result.vulnerable[0]!.advisories[0]!.summary).not.toBe("");
  });

  test("asks OSV for npm packages by name, once for each name, and decides on the version itself", async () => {
    await scan(service, sampleApp);

    expect(osv.queries.map((query) => query.name).sort()).toEqual(["ansi-regex", "left-pad", "lodash", "minimist", "uses-old-things"]);
    expect(new Set(osv.queries.map((query) => query.ecosystem))).toEqual(new Set(["npm"]));
    expect(osv.queries.every((query) => query.version === undefined)).toBe(true);
  });

  test("follows every page of an answer", async () => {
    osv.answersInPagesOf(3);

    const result: Scan = (await scan(service, sampleApp)).body;

    expect(osv.queries.filter((query) => query.name === "lodash").map((query) => query.page)).toEqual([1, 2, 3, 4]);
    // One advisory from the first page and one from the last.
    expect(found(result)["lodash@4.17.11"]).toEqual(expect.arrayContaining(["GHSA-29mw-wpgm-hmr9", "GHSA-xxjr-mmjv-4gpg"]));
    expect(result.unknown).toEqual([]);
  });

  test("a page that fails makes the package unknown, not checked against the pages that came", async () => {
    osv.answersInPagesOf(3);
    osv.failsFor("lodash", 2);

    const response = await scan(service, sampleApp);

    const result: Scan = response.body;
    expect(response.status).toBe(200);
    expect(result.checked).toBe(7);
    expect(result.unknown).toEqual([
      { name: "lodash", version: "4.17.11", reason: "advisories_unavailable" },
      { name: "lodash", version: "4.17.21", reason: "advisories_unavailable" },
    ]);
    expect(found(result)).toEqual({ "ansi-regex@6.2.1": ["MAL-2025-46966"] });
    expect(service.log()).toContain("advisories unavailable for lodash@4.17.11");
  });

  test("an answer that cannot be read makes the package unknown", async () => {
    osv.answersWith("a", 200, "<html>not what was asked</html>");
    osv.answersWith("b", 200, JSON.stringify({ vulns: "none" }));
    osv.answersWith("c", 200, JSON.stringify({ vulns: [{ summary: "an advisory with no identifier", affected: [] }] }));
    // A range that never says where it starts would hold no version, and the package would pass for safe.
    osv.answersWith(
      "d",
      200,
      JSON.stringify({ vulns: [{ id: "X-1", affected: [{ package: { name: "d", ecosystem: "npm" }, ranges: [{ type: "SEMVER", events: [{ fixed: "2.0.0" }] }] }] }] }),
    );
    osv.answersWith(
      "e",
      200,
      JSON.stringify({ vulns: [{ id: "X-2", affected: [{ package: { name: "e", ecosystem: "npm" }, versions: ["one point oh"] }] }] }),
    );

    const result: Scan = (await scan(service, lockfileOf(["a", "1.0.0"], ["b", "1.0.0"], ["c", "1.0.0"], ["d", "1.0.0"], ["e", "1.0.0"], ["left-pad", "1.3.0"]))).body;

    expect(result.checked).toBe(6);
    expect(result.vulnerable).toEqual([]);
    expect(result.unknown.map((one) => `${one.name}: ${one.reason}`)).toEqual([
      "a: advisories_unavailable",
      "b: advisories_unavailable",
      "c: advisories_unavailable",
      "d: advisories_unavailable",
      "e: advisories_unavailable",
    ]);
  });

  test("a package whose name or version cannot be read is unknown, and OSV is not asked about it", async () => {
    const result: Scan = (await scan(service, lockfileOf(["lodash", "four"], ["two words", "1.0.0"]))).body;

    expect(result).toEqual({
      checked: 2,
      vulnerable: [],
      unknown: [
        { name: "lodash", version: "four", reason: "version_unreadable" },
        { name: "two words", version: "1.0.0", reason: "name_unreadable" },
      ],
    });
    expect(osv.queries).toEqual([]);
  });

  test("does not ask OSV for more than a few things at once", async () => {
    osv.answersAfter(40);
    const many = Array.from({ length: 40 }, (_, index): [string, string] => [`package-${index}`, "1.0.0"]);

    const result: Scan = (await scan(service, lockfileOf(...many))).body;

    expect(result).toEqual({ checked: 40, vulnerable: [], unknown: [] });
    expect(osv.queries).toHaveLength(40);
    expect(osv.mostAtOnce).toBeGreaterThan(1);
    expect(osv.mostAtOnce).toBeLessThanOrEqual(8);
  });

  test.each([
    ["a body that is not JSON", "this is not a lockfile", "(body)"],
    ["a lockfile of the first format", JSON.stringify({ lockfileVersion: 1, dependencies: {} }), "lockfileVersion"],
    ["a lockfile with no list of packages", JSON.stringify({ lockfileVersion: 3 }), "packages"],
  ])("refuses %s, and says what is wrong", async (_, body, field) => {
    const response = await scan(service, body);

    expect(response.status).toBe(400);
    expect(response.body.error).toBe("The lockfile was refused.");
    expect(response.body.violations).toEqual([{ field, message: expect.any(String) }]);
    expect(osv.queries).toEqual([]);
  });

  test("refuses a request with no body", async () => {
    const response = await request(service.url).post("/scans");

    expect(response.status).toBe(400);
    expect(response.body.violations).toEqual([{ field: "(body)", message: expect.any(String) }]);
  });
});

describe("a scan that cannot reach OSV", () => {
  test("answers that every package is unknown, when OSV is not there", async () => {
    const alone = await startService({ OSV_API_URL: "http://127.0.0.1:9" });
    try {
      const response = await scan(alone, lockfileOf(["lodash", "4.17.11"], ["minimist", "1.2.8"]));

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        checked: 2,
        vulnerable: [],
        unknown: [
          { name: "lodash", version: "4.17.11", reason: "advisories_unavailable" },
          { name: "minimist", version: "1.2.8", reason: "advisories_unavailable" },
        ],
      });
    } finally {
      await alone.stop();
    }
  });

  test("stops waiting at its time limit, and answers unknown for what it did not get", async () => {
    const hurried = await startService({ OSV_API_URL: osv.url, SCAN_TIME_LIMIT_MS: "300" });
    osv.answersAfter(3000);
    try {
      const started = Date.now();
      const response = await scan(hurried, lockfileOf(["lodash", "4.17.11"]));

      expect(Date.now() - started).toBeLessThan(2000);
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ checked: 1, vulnerable: [], unknown: [{ name: "lodash", version: "4.17.11", reason: "advisories_unavailable" }] });
    } finally {
      await hurried.stop();
    }
  });
});

describe("the settings", () => {
  test.each([
    ["OSV_API_URL", "not an address"],
    ["OSV_API_URL", "ftp://example.org"],
    ["PORT", "eighty"],
    ["PORT", "70000"],
    ["SCAN_TIME_LIMIT_MS", "0"],
    ["SCAN_TIME_LIMIT_MS", "soon"],
    ["VERDICT_CHECK_INTERVAL_MS", "0"],
    ["VERDICT_LIST_FILE", "no/such/file.json"],
  ])("the service does not start when %s is %j, and says which setting is wrong", async (name, value) => {
    const ended = await runServiceThatDoesNotStart({ OSV_API_URL: osv.url, [name]: value });

    expect(ended.exitCode).toBe(1);
    expect(ended.log).toContain(name);
    expect(ended.log).not.toContain('"event":"listening"');
  });

  test("the service starts with no setting at all, on its defaults", async () => {
    const byDefault = await startService({});
    try {
      expect(byDefault.log()).toContain('"osvApiUrl":"https://api.osv.dev"');
    } finally {
      await byDefault.stop();
    }
  });
});
