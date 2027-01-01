import fs from "node:fs";
import http from "node:http";
import { AddressInfo } from "node:net";
import path from "node:path";

const savedResponses = path.resolve(__dirname, "../../fixtures/osv");

interface Query {
  name: string;
  ecosystem: string;
  version: unknown;
  page: number;
}

/**
 * Stands in for api.osv.dev, since the tests run without network access.
 * It answers POST /v1/query with the response saved for the package in test/fixtures/osv/,
 * and with an empty object for a package that has none, as OSV.dev does.
 * A query that gives a version has its own saved response, such as lodash@4.17.11.json.
 * Where a method takes the subject of a query, it is "lodash" for the first kind and "lodash@4.17.11" for the second.
 */
export class OsvStandIn {
  readonly #server: http.Server;
  readonly #canned = new Map<string, { status: number; body: string }>();
  readonly #failingFromPage = new Map<string, number>();
  #pageSize = Number.POSITIVE_INFINITY;
  #delayInMilliseconds = 0;
  #underWay = 0;

  /** Every query received since the last reset. */
  queries: Query[] = [];
  /** The largest number of queries that were under way at the same moment. */
  mostAtOnce = 0;

  private constructor(server: http.Server) {
    this.#server = server;
  }

  static async start(): Promise<OsvStandIn> {
    const server = http.createServer();
    const standIn = new OsvStandIn(server);
    server.on("request", (request, response) => void standIn.#answer(request, response));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return standIn;
  }

  get url(): string {
    return `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    this.#server.closeAllConnections();
    await new Promise((resolve) => this.#server.close(resolve));
  }

  reset(): void {
    this.#canned.clear();
    this.#failingFromPage.clear();
    this.#pageSize = Number.POSITIVE_INFINITY;
    this.#delayInMilliseconds = 0;
    this.queries = [];
    this.mostAtOnce = 0;
  }

  /** Splits every answer into pages, each with a token for the next one, as OSV.dev does for long answers. */
  answersInPagesOf(size: number): void {
    this.#pageSize = size;
  }

  /** Answers with an error for this subject, from the given page on. */
  failsFor(subject: string, fromPage = 1): void {
    this.#failingFromPage.set(subject, fromPage);
  }

  /** Answers for this subject with exactly this, whatever is saved for it. A later page can have an answer of its own. */
  answersWith(subject: string, status: number, body: string, page = 1): void {
    this.#canned.set(`${subject} ${page}`, { status, body });
  }

  answersAfter(milliseconds: number): void {
    this.#delayInMilliseconds = milliseconds;
  }

  async #answer(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    if (request.method !== "POST" || request.url !== "/v1/query") {
      response.writeHead(404).end();
      return;
    }
    this.#underWay++;
    this.mostAtOnce = Math.max(this.mostAtOnce, this.#underWay);
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const asked = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const query: Query = {
        name: asked.package?.name,
        ecosystem: asked.package?.ecosystem,
        version: asked.version,
        page: asked.page_token === undefined ? 1 : Number(String(asked.page_token).replace("page-", "")),
      };
      this.queries.push(query);

      if (this.#delayInMilliseconds > 0) {
        await new Promise((resolve) => setTimeout(resolve, this.#delayInMilliseconds));
      }
      const { status, body } = this.#answerTo(query);
      response.writeHead(status, { "content-type": "application/json" }).end(body);
    } finally {
      this.#underWay--;
    }
  }

  #answerTo(query: Query): { status: number; body: string } {
    const subject = query.version === undefined ? query.name : `${query.name}@${query.version}`;
    const canned = this.#canned.get(`${subject} ${query.page}`);
    if (canned !== undefined) return canned;

    if (query.page >= (this.#failingFromPage.get(subject) ?? Number.POSITIVE_INFINITY)) {
      return { status: 500, body: JSON.stringify({ code: 13, message: "internal error" }) };
    }

    const saved = path.join(savedResponses, `${subject}.json`);
    if (query.ecosystem !== "npm" || !fs.existsSync(saved)) {
      return { status: 200, body: "{}" };
    }

    const advisories: unknown[] = JSON.parse(fs.readFileSync(saved, "utf8")).vulns ?? [];
    const pageSize = Math.min(this.#pageSize, advisories.length);
    const start = (query.page - 1) * pageSize;
    const page: { vulns: unknown[]; next_page_token?: string } = { vulns: advisories.slice(start, start + pageSize) };
    if (start + pageSize < advisories.length) {
      page.next_page_token = `page-${query.page + 1}`;
    }
    return { status: 200, body: JSON.stringify(page) };
  }
}
