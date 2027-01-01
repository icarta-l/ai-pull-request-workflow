---
paths:
  - "src/delivery/**"
  - "src/components/*/*.ts"
  - "src/components/*/internal/*/main/**"
---

# Main layer

The service follows Clean Architecture in four layers: main, presentation, use case, domain. Source-code dependencies only point inward, and this is the outermost layer. Everything tied to a specific technology lives here: the runtime, the HTTP server, the clients of outside services, npm packages. It is the only layer allowed to import an npm package or a `node:` module, and the only one allowed to use the globals that reach the outside world (`process`, `console`, `fetch`, timers).

## Where it lives

The main layer is in three places, each with its own job:

| Place | Job |
|---|---|
| `src/delivery/` | **Delivery**: the process, the HTTP server, the settings, the clients of outside services, what one request sees of them in `infrastructure/`, and the entries of each feature in `<component>/<feature>/`: `router.ts` for HTTP, `schedule.ts` for a timer, `command.ts` for the command line |
| `src/components/<component>/api.ts` | **Component API**: the only door into a component; it hands out the input port of each feature |
| `src/components/<component>/internal/<feature>/main/` | **Feature main**: the implementations of the feature's gateways |

The folder at the root is called `delivery`, not `main`, although it is the "Main" of Clean Architecture. Only the folders inside the features are called `main`.

The code that talks to an outside service lives inside each component, under the component's `internal/` folder. The ESLint configuration refuses an import of `src/components/<component>/internal/` from a file outside `src/components/<component>/`, so `npm run lint` fails if the delivery folder, the presentation or another component tries to reach it. TypeScript itself would allow the import: if the configuration does not refuse it, fix the configuration before relying on the folder. The only way to what a component knows is its API, and the API hands out nothing but input ports. Every access therefore runs the full workflow of a feature, with its validation, access and authorisation rules.

The whole repository is laid out like this:

```
src/
├── delivery/                    the root of the main layer: main.ts, router.ts,
│   │                            and one program per command, e.g. check-verdicts.ts
│   ├── infrastructure/          what one request sees of each outside service
│   └── <component>/             e.g. vulnerability-checking
│       └── <feature>/           e.g. lockfile-scan
│           ├── router.ts        feature router, when HTTP reaches the feature
│           ├── schedule.ts      feature schedule, when a timer starts it
│           └── command.ts       feature command, when the command line starts it
├── presentation/                Presentation layer
│   └── <component>/             e.g. vulnerability-checking
│       └── <feature>/           e.g. lockfile-scan
│           └── <interface>/     one folder per type of interface, e.g. web
│               └── tests/       the tests of that interface
└── components/
    └── <component>/                 e.g. vulnerability-checking
        ├── api.ts                   component API
        ├── <feature>/               public side of a feature, e.g. lockfile-scan
        │   └── <Name>UseCase/       input port, output port, DTOs, error classes
        └── internal/                closed by the linter to everything outside the component
            ├── builder/             input port builder (use case layer)
            ├── domain/              Domain layer, shared by the component's features
            └── <feature>/           private side of the same feature
                ├── <Name>UseCase/   gateways and use case implementation
                ├── main/            feature main
                └── tests/           the use case tests of the feature
test/
├── fixtures/                    saved answers of outside services
└── integration/                 black-box tests of the running service
```

Component and feature folders are lowercase with hyphens and carry the same names under `delivery/`, `presentation/` and `components/`. Several of them export the same names (`InputPort`, `RequestDTO`, `addRoutes`), so import each as a namespace (`import * as`) named after what it is: `scanLockfileUseCase`, `lockfileScanWeb`, `lockfileScanGateways`, `lockfileScanRouter`, `vulnerabilityChecking`, `builder`, `infrastructure`.

## Delivery

`src/delivery/` has a root and, below it, one folder per feature. The root holds `main.ts`, the program Node runs. Nothing imports a file of the root, so no inner layer depends on it.

The root holds what belongs to the whole service:

- **Bootstrap**, in `main.ts`: reading the environment, handling signals, starting and stopping the HTTP server, logging.
- **The settings**: every environment variable is read in `main.ts`. When a setting the service cannot run without is missing or wrong, the service logs which one and does not start. A secret is never written to the log.
- **The clients of outside services**: each is built here, once for the whole process, and passed to every feature router that needs it. Building one makes no request, so the service starts while the outside service cannot be reached.
- **The root router**, in `router.ts`: it creates the router of the HTTP library and hands it to each feature router, with the logger and with what that feature needs of the things the root built or read: a client, a setting. The only routes it declares itself are the ones that belong to no feature, such as a health check.
- **The metrics registry**: built here once for the whole process, and passed to every feature schedule or feature router that exposes a metric. The root router serves it at `GET /metrics`, a route that belongs to no feature.
- **The start of the schedules**, in `main.ts`: it starts each feature schedule, with the logger and what that feature needs, and stops them when the service shuts down.

Nothing is wired at startup. No input port and no controller is built there: the feature router asks for the input port when a request arrives, and the feature schedule when a run starts, as described below.

The root imports the feature routers, the feature schedules, the feature commands and `infrastructure`, and nothing else of this project: no component API, no presentation, no use case.

### Request-scoped infrastructure

`src/delivery/infrastructure/`, imported as `infrastructure`, with one file per outside service. Each file has the same two levels: the client the whole process shares, and that client as a single request sees it, together with the `AbortSignal` of that request.

```ts
// once, in main.ts
const osvClient = infrastructure.newOsvClient(osvApiUrl);

// for every request, in a feature router
const osv = infrastructure.osvFor(signal, osvClient);

osv.client(); // the client, the same for every request
osv.signal(); // the AbortSignal of this request
```

The names are only an example; the two levels are what matters. The second one exists so that the signal reaches the gateway implementations without passing through the presentation or the use case. No controller, input port, use case or gateway interface takes an `AbortSignal`: it travels inside the request-scoped object, from the feature router that creates it to the gateway implementation that uses it.

- **The request-scoped object has two accessors and nothing else.** It does not wrap the calls to the outside service: a gateway implementation makes them with `client()` and passes `signal()`.
- **A feature router creates one for every request**, from the client it was given and the signal it chose for that request.
- **It lasts as long as the request.** Nothing keeps it, or anything built from it, for a later request. If something does, its calls fail with an aborted signal.
- **It decides nothing.** What to ask the outside service and what an answer means belong to the gateway implementations and, behind them, to the use case.
- **The address of an outside service comes from the settings**, never from a request.
- **It is imported by the root, the feature routers, the component APIs and the gateway implementations**, which are all main. The presentation, the use case and the domain never import it.

### Feature routers

Delivery follows the same hierarchy as the presentation and the components. The routes of a feature, and the handlers behind them, are in `src/delivery/<component>/<feature>/router.ts`, with the component and feature names the feature has everywhere else. The router of the lockfile scan is `src/delivery/vulnerability-checking/lockfile-scan/router.ts`.

```ts
export function addRoutes(router: Router, osvClient: infrastructure.OsvClient, logger: Logger): void {
  router.post("/scans", scanHandler(osvClient, logger));
}

// inside the handler, for every request
const scanLockfileInputPort = vulnerabilityChecking.scanLockfileInputPort(infrastructure.osvFor(signal, osvClient));
const response = await lockfileScanWeb.scanLockfile(scanLockfileInputPort, { body });
```

`Router` and `Logger` stand for the types of the HTTP library and of the logger the project uses.

- **One folder per feature, and in it `router.ts` for everything HTTP.** A feature gets its router with its first route. A feature that is not reached over HTTP has no router; it still has its folder here, with the entry that starts it (a feature schedule, below).
- **The root imports it as a namespace named `<feature>Router`** (`lockfileScanRouter` for `lockfile-scan/`).
- **It exports one function, `addRoutes`**, which takes the router of the HTTP library, the clients the feature needs and the logger, and registers the routes of the feature. Nothing else in the file is exported.
- **A feature that needs something else the root built or read takes it as a further argument of `addRoutes`**, before the logger. A feature that talks to no outside service takes no client. The router treats a setting as a value to pass on to the component API without reading it.
- **It holds everything of the HTTP library for its feature**: the method and path of each route, the handler, the logging of what the response DTO says to log, and the technical policy of those requests (a timeout, a body size limit, what aborts the signal).
- **A route of a feature is never declared in the root router.** Adding a feature adds a folder here and one `addRoutes` call in the root router.
- **The handler does the same four things for every request, in this order.** It chooses the signal of the request. It binds each client to that signal with the `infrastructure` function for it, all to the same signal. It asks the API of its component for the input port of its feature, passing what it bound. It fills the request DTO, awaits the controller with the input port, and writes the response DTO.
- **A feature that needs another component gets that component's input port in the same step.** When the controller takes the input port of a use case of another component, the handler asks that component's API for it, with the same request-scoped objects, and passes it to the controller beside the feature's own. It does nothing else with it: the controller decides the order of the calls and what a refusal means, as the presentation-layer rule describes.
- **An input port is built for one request and dropped after it.** The router does not keep an input port between requests and never calls a method of an input port itself, its own component's or another's: the controller does.
- **A client is only passed on.** The router gives it to the `infrastructure` function and does nothing else with it: it makes no call to the outside service, and it does not hand the bare client to anything else.
- **It imports the API of its own component, the presentation folder of its own feature, `infrastructure`, the HTTP library and the logger, nothing else.** The one exception is the API of another component, imported only to get an input port its controller takes. Not a use case folder: the type of an input port is never written here. Not the presentation of another feature, not another feature router. It does not read the environment. A small helper every router needs, such as the one that writes the response DTO, is repeated in each. If two feature routers seem to need more than that in common, raise it with the user before importing across them.
- **Only the root of delivery imports a feature router.** Nothing stops other code from importing it: this is a rule to keep.

### Feature schedules

No HTTP endpoint does not mean no delivery. A feature that a timer starts has its entry in the same place, `src/delivery/<component>/<feature>/schedule.ts`, beside `router.ts` when the feature has both. It is a feature router without the routes: a run is a request in everything but how it begins, so what these rules say of a request (its signal, its request-scoped objects, its input port) holds for a run.

```ts
export function startSchedule(
  osvClient: infrastructure.OsvClient,
  metrics: MetricsRegistry,
  intervalInMilliseconds: number,
  logger: Logger,
): () => void

// inside, for every run
const compareVerdictsInputPort = vulnerabilityChecking.compareVerdictsInputPort(infrastructure.osvFor(signal, osvClient));
const response = await verdictComparisonSchedule.compareVerdicts(compareVerdictsInputPort, request);
```

The names are only an example; the shape is what matters:

- **It exports one function, `startSchedule`**, which takes the clients the feature needs, the metrics registry when the feature exposes metrics (`MetricsRegistry` stands for the type of the metrics library), how often to run and the logger, starts the timer, and returns the function that stops it. The root calls the first at startup and the second at shutdown. The root imports the file as a namespace named `<feature>Schedule`.
- **Every run does the four things a handler does, in the same order.** It chooses the signal of the run. It binds each client to that signal with the `infrastructure` function for it. It asks the API of its component for the input port of its feature, passing what it bound. It fills the request DTO, awaits the controller with the input port, and does what the response DTO says.
- **It goes through the presentation.** The feature has a presentation folder for this interface (`schedule/`), with its own request DTO, response DTO, controller and presenter. The schedule never calls a method of an input port itself.
- **It waits for the response.** The run is over when the controller's promise has resolved, and what the response DTO says to log or to expose is handled here, with the library that does it.
- **Nothing is kept from one run to the next.** The input port, the gateways and the request-scoped objects are built for a run and dropped after it. The metrics registry is the one thing that outlives a run, and it belongs to the root.
- **The metrics of a run replace the metrics of the run before.** The names, labels and values are in the response DTO; the schedule clears what the earlier run wrote for this feature and writes what this one says, so a series the response no longer holds is gone from `GET /metrics`. A metric the response DTO does not mention is left as it was. The schedule does not choose a name, a label or a value, and does not decide whether a run counts as a success.
- **How often it runs arrives as an argument.** The root reads it from the settings, so a test can start the service with a short interval. The rest of the technical policy is decided here: how long a run may last, and what happens when one is still going at the next tick.
- **It imports what a feature router imports, without the HTTP library**, and only the root of delivery imports it.

### Feature commands

A feature started from the command line is the same chain again, run once. It is not part of the service: it is a program of its own, which starts, does one run and exits. So it is in two files, as the service is in `main.ts` and a feature schedule.

```ts
// src/delivery/check-verdicts.ts, the program `npm run check:verdicts` runs
const osvClient = infrastructure.newOsvClient(osvApiUrl);
process.exitCode = await verdictComparisonCommand.runCommand(osvClient, logger);

// src/delivery/vulnerability-checking/verdict-comparison/command.ts
export async function runCommand(osvClient: infrastructure.OsvClient, logger: Logger): Promise<number>

// inside, once
const compareVerdictsInputPort = vulnerabilityChecking.compareVerdictsInputPort(infrastructure.osvFor(signal, osvClient));
const response = await verdictComparisonCli.compareVerdicts(compareVerdictsInputPort, request);
```

The names are only an example; the two files are what matters:

- **The program is a file in the root of delivery, beside `main.ts`, named after the command** (`check-verdicts.ts` for `npm run check:verdicts`). It does for one run what `main.ts` does for the service: it reads the environment, builds the clients, calls the feature command and sets the exit code of the process to what that returns. It starts no HTTP server and no timer, and it does not import `main.ts`.
- **The feature command is `src/delivery/<component>/<feature>/command.ts`**, beside `router.ts` and `schedule.ts` when the feature has them. It exports one function, `runCommand`, which takes the clients the feature needs and the logger, and resolves with the exit code. The program imports it as a namespace named `<feature>Command`.
- **The run does the four things a handler does, in the same order.** It chooses the signal of the run. It binds each client to that signal. It asks the API of its component for the input port. It fills the request DTO from the arguments of the command, awaits the controller with the input port, writes the text of the response DTO to the standard output and returns its exit code.
- **It goes through the presentation.** The feature has a presentation folder for this interface (`cli/`), a sibling of `schedule/` and `web/`. The same use case stands behind all of them, so what the command shows is what the service does.
- **The feature command does not choose the exit code or the words.** Both are in the response DTO. It copies them, as a router copies a status code and a body.
- **A program that could not do its work never exits with 0.** A missing setting, or anything thrown before the controller has answered, ends it with the code that means the command could not run, and the log says why.
- **It imports what a feature router imports, without the HTTP library**, and only its program imports it.

### What delivery decides

Keep it humble. A feature router fills a request DTO, calls the controller and writes the response DTO; it does not choose a status code or build a body. A condition here that depends on what the data means is a sign the code belongs further in.

Technical policy does belong here: timeouts, header and body size limits, connection settings, graceful shutdown. So does the signal of a request: the feature router decides it, for example by giving a scan a time limit, and nothing further in can change it. Policy of the service as a whole is in the root; policy of the requests of one feature is in that feature's router.

Environment variables are read in the programs of the root, `main.ts` and the one of each command, and nowhere else. Other code receives what it needs as plain arguments.

## Component API

One file at the root of the component folder, `api.ts`, imported as a namespace named after the folder in camelCase (`vulnerabilityChecking` for `vulnerability-checking/`). It is main in meaning, but it sits inside the component so the component can keep its inner workings to itself.

```ts
export function scanLockfileInputPort(osv: infrastructure.Osv): scanLockfileUseCase.InputPort {
  const advisories = lockfileScanGateways.newAdvisorySource(osv);
  return builder.buildScanLockfileInputPort(advisories);
}
```

The names are only an example; the shape is what matters:

- **One function per feature, named `<useCase>InputPort`, that returns the feature's input port.** Each function returns a different input port. Input ports are the only thing a component hands out.
- **It mirrors the input port builder.** Both return the same type. The builder takes the gateways as interfaces; the API function takes the real infrastructure and chooses the implementations.
- **Each function does two things and nothing else**: it builds the feature's gateways from the feature's `main/` folder and gives them to the input port builder, whose result it returns. It holds no rule, no validation and no decision.
- **It takes the request-scoped infrastructure as its arguments**, such as an `infrastructure.Osv`, and passes each to the gateway constructors as it is. It does not call `signal()` or `client()`: it knows nothing of the signal, and an `AbortSignal` is never one of its parameters.
- **A setting the use case needs is a plain argument**, passed to the input port builder as it is. The function does not read the environment and does not judge the value.
- **It is called by the feature's router, once for every request, or by the feature's schedule, once for every run**, and in the same way by the router of a feature of another component whose controller takes that input port. The input port it returns belongs to that request. So it must stay cheap: it allocates the gateways and the use case and does nothing else. Anything costly to build, or that must be shared between requests, is built once in the root of delivery and arrives here as an argument, inside the request-scoped object.
- **A component or a feature never builds its own client of an outside service.** The delivery folder builds one, and every request-scoped object carries that same client.
- **It is the only code that imports a feature's `main/` folder.** It does not import the private side of a use case: the builder is its way in. Inside the component the linter allows both, so this is a rule to keep.
- **It exposes nothing else.** No gateway, no domain type and no way to call an outside service leaves the component through it.

## Feature main

`src/components/<component>/internal/<feature>/main/`, beside the private side of the feature's use case. It holds the implementations of the gateway interfaces declared there: the ones that talk to an outside service, written with that service's client; the clock and the source of random values, written with what Node offers.

Its `index.ts` exports one function per gateway, named `new<Gateway>`, that returns the gateway interface. The component API imports it as a namespace named `<feature>Gateways` (`lockfileScanGateways`).

- **Take the request-scoped infrastructure as the argument of that function**, such as an `infrastructure.Osv`. Do not build a client here.
- **A gateway implementation belongs to one request.** It is built when the request arrives and holds the request-scoped object, nothing else. Its methods take no `AbortSignal`, because the gateway interface they implement has none.
- **Every call to the outside goes through `client()` and is given `signal()`**, both of the request-scoped object the implementation holds. Never pass another signal, such as a new `AbortSignal.timeout(...)`, and never derive one here: which signal a request runs with was decided by the feature router.
- **Declare the interface the class implements** (`implements scanLockfilePrivate.AdvisorySource`), so the compiler checks it where it is written.
- **Fetch and store exactly what is asked.** Honour the contract written on the gateway interface, such as following every page of an answer before resolving. Make no business decision.
- **Translate between domain types and what the outside speaks here.** The paths, field names and paging of an outside API appear in a feature's `main/` folder, and nowhere else.
- **Report failures by rejecting with a wrapped error**: `new Error("...", { cause })`. Do not turn a failure of the outside into a business outcome. An answer that could not be fetched in full is a rejection, never a shorter list: the use case would read a shorter list as "nothing else is known".
- **Every promise is awaited.** A call left without `await` fails where nothing catches it.

It imports the private side of its own use case, its component's `domain` folder, `infrastructure`, and the library of what it talks to. It is imported by its own component's API and by nothing else. The linter stops the delivery folder and the other components; not importing it from another feature of the same component is a rule to keep.

## Tests

The main layer is tested only through the running service. No test calls a router, a component API function or a gateway implementation directly. The integration tests in `test/integration/` cover all three of its places for real: they start the delivery program as a process of its own, with its settings in the environment, and talk to it over HTTP. Gateway implementations are tested there, not against a mocked HTTP client.

The outside services are the one thing those tests stand in for, because `npm test` runs without network access. A test starts a small HTTP server that answers with the saved responses in `test/fixtures/`, and the service is pointed at it through the setting that holds the address of that outside service. The service's own code is not replaced: the real gateway implementations call that server, follow its pages and read its answers. A test that needs a service with other settings, or needs to read the log, starts a second process.

A feature schedule is tested the same way: the test starts the service with a short interval and checks what a run leaves visible from outside, such as a metric. A feature command is tested by running its program as a process, pointed at the same stand-in server, and checking what it prints and the code it exits with.

A mistake in how the answer of an outside service is read (a field, a page) is a mistake of this layer, and it is reproduced here, with the saved response that shows it. A mistake in what is decided from a well-read answer belongs to a use case test.

A change to this layer starts with a failing integration test: a new route, a new schedule, a new command and a new gateway implementation each get one before the code is written. A new feature router is written for the route that test asks for, not ahead of it.
