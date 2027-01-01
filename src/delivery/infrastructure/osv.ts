/** What OSV.dev answered, before anyone reads a meaning into it. */
export interface Answer {
  status: number;
  body: string;
}

// Technical policy: a scan asks about hundreds of packages, and they are not all asked at the same moment.
const mostCallsAtOnce = 8;

/**
 * The client of OSV.dev the whole process shares: where the service is, and how many calls go out at once.
 * It knows nothing of what is asked or what an answer means.
 */
export class OsvClient {
  readonly #address: string;
  readonly #waiting: (() => void)[] = [];
  #underWay = 0;

  constructor(apiUrl: string) {
    this.#address = apiUrl.replace(/\/+$/, "");
  }

  /** Sends one call and resolves with its answer, whatever the status. Rejects when no answer came. */
  async post(path: string, body: unknown, signal: AbortSignal): Promise<Answer> {
    await this.#turn(signal);
    try {
      const response = await fetch(this.#address + path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal,
      });
      return { status: response.status, body: await response.text() };
    } finally {
      this.#done();
    }
  }

  /** Resolves when this call may go out. A call that is aborted while it waits gives up its place. */
  #turn(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    if (this.#underWay < mostCallsAtOnce) {
      this.#underWay++;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const go = () => {
        signal.removeEventListener("abort", giveUp);
        resolve();
      };
      const giveUp = () => {
        this.#waiting.splice(this.#waiting.indexOf(go), 1);
        reject(signal.reason);
      };
      signal.addEventListener("abort", giveUp, { once: true });
      this.#waiting.push(go);
    });
  }

  /** Hands the place of a finished call to the next one waiting. */
  #done(): void {
    const next = this.#waiting.shift();
    if (next === undefined) {
      this.#underWay--;
    } else {
      next();
    }
  }
}

/** OSV.dev as a single request sees it: the client of the process, with the signal of that request. */
export class Osv {
  readonly #signal: AbortSignal;
  readonly #client: OsvClient;

  constructor(signal: AbortSignal, client: OsvClient) {
    this.#signal = signal;
    this.#client = client;
  }

  client(): OsvClient {
    return this.#client;
  }

  signal(): AbortSignal {
    return this.#signal;
  }
}

/** Once, in the root of delivery. Makes no call. */
export function newOsvClient(apiUrl: string): OsvClient {
  return new OsvClient(apiUrl);
}

/** For every request, in a feature entry. */
export function osvFor(signal: AbortSignal, client: OsvClient): Osv {
  return new Osv(signal, client);
}
