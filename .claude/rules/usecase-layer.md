---
paths:
  - "src/components/*/*/*UseCase/**"
  - "src/components/*/internal/*/*UseCase/**"
  - "src/components/*/internal/builder/**"
  - "src/components/*/internal/*/tests/**"
---

# Use Case layer

The service follows Clean Architecture in four layers: main, presentation, use case, domain. Source-code dependencies only point inward. This layer sits just outside the domain and holds what a feature does: its business rules, its validation, its access and authorisation rules, and the creation of Entities and Value Objects.

It talks to the rest of the system only through interfaces it declares itself: an input port and an output port for the presentation, and gateways for the infrastructure.

## Where it lives

Inside a component folder, `src/components/<component>/`, split between a public side and the component's `internal/` folder:

```
src/components/vulnerability-checking/   component
├── lockfile-scan/                       feature, public side
│   └── ScanLockfileUseCase/             input port, output port, DTOs, error classes
└── internal/                            closed by the linter to everything outside the component
    ├── builder/                         the input port builder, one per component
    └── lockfile-scan/                   feature, private side
        ├── ScanLockfileUseCase/         gateways and use case implementation
        └── tests/                       the use case tests of the feature
```

The feature folder has the same name on both sides. The feature's `main/` folder, on the private side, and the component API at the component root belong to the main layer and have their own rule.

## What the linter enforces, and what it does not

TypeScript lets any file import any other, so nothing in the language closes `internal/`. The ESLint configuration does: a file outside `src/components/<component>/` that imports from `src/components/<component>/internal/` is an error, and `npm run lint` fails. The presentation, the delivery folder and the other components therefore cannot import the gateways, the use case implementation or the builder. Anything that must stay hidden from them goes under `internal/`, and anything they need goes on the public side.

If the ESLint configuration does not refuse such an import, fix the configuration before relying on the folder.

Inside the component the linter does not help, so these stay rules:

- A feature does not import the private side of another feature.
- Only the input port builder calls the function that creates a use case implementation.
- The component API does not import a private use case folder: the builder is its way in.

## Name the use case folder after what it does

The folder is never a generic `usecase`. It is named `<Verb><Object>UseCase`, such as `ScanLockfileUseCase`, so that opening a feature folder says what the system does. Each feature has one, with the same name on the public and the private side.

Three details follow from that name:

- **The name ends in `UseCase`.** That suffix is how this rule file is matched to the folder.
- **Each side is imported as a namespace** (`import * as`). The public one is the folder name with a lowercase first letter, `scanLockfileUseCase`. The private one swaps the ending, `scanLockfilePrivate`, so the two are never confused. Every use case exports the same names (`InputPort`, `Input`, `Output`), and the namespace is what tells them apart.
- **Write the import path with the folder's exact capitals.** macOS accepts a wrong case, the Linux build does not.

## Public and private

| | Public side | Private side, under `internal/` |
|---|---|---|
| Holds | the input port, the output port, the input and output data, the error classes | the gateways and the use case implementation |
| Used by | the presentation, the component API, the builder, the tests | the builder, the feature's `main/` folder, the feature's `tests/` folder |

Each of the two folders has an `index.ts`, and it is the only file other folders import. What a side exposes is what its `index.ts` exports.

```ts
// public side: lockfile-scan/ScanLockfileUseCase/

/** Input port: what the presentation calls. */
export interface InputPort {
  scanLockfile(input: Input, output: OutputPort): Promise<void>;
}

/** Output port: what the presentation implements to receive the result. */
export interface OutputPort {
  lockfileScanned(output: Output): void;
}
```

```ts
// private side: internal/lockfile-scan/ScanLockfileUseCase/

/** Gateway: what the feature's main folder implements. */
export interface AdvisorySource {
  /** Resolves with every advisory known for the package, or rejects. Never part of them. */
  advisoriesFor(name: domain.PackageName): Promise<domain.Advisory[]>;
}

/** Called by the input port builder and by nothing else. */
export function create(advisories: AdvisorySource): scanLockfileUseCase.InputPort {
  return new UseCase(advisories);
}

class UseCase implements scanLockfileUseCase.InputPort {
  // ...
}
```

The names are only an example; the parts are what matters:

- **The input port**: an interface with one method, named after the use case, that takes the input data and the output port, and nothing else. It returns a `Promise<void>`, because the gateways behind it wait on the outside world. The component API returns the input port to the feature's router in the delivery folder, which hands it to the presentation's controller. A feature of another component that needs this use case gets the same input port the same way: its router asks this component's API and hands it to its own controller.
- **The output port**: an interface through which the use case hands over its result.
- **The input and output data**: plain object types, the DTOs of the use case.
- **The error classes** the use case throws when it refuses a request.
- **The gateways**: interfaces for everything the use case needs from the outside world.
- **The implementation**: a class that is not exported and implements the input port. The exported `create` function takes the gateways and returns the interface. The implementation is built for one request, with gateways that belong to that request, and is dropped when the request ends. It holds its gateways and nothing else, and its constructor only stores them: it must cost nothing to build.

## The input port builder

`src/components/<component>/internal/builder/`, one folder named `builder` per component.

```ts
export function buildScanLockfileInputPort(
  advisories: scanLockfilePrivate.AdvisorySource,
): scanLockfileUseCase.InputPort {
  return scanLockfilePrivate.create(advisories);
}
```

- **One function per feature, named `build<UseCase>InputPort`.**
- **It takes the gateways as interfaces and returns the input port**, the same type the component API function for that feature returns. The API function takes the real infrastructure; the builder does not know which implementations it is given.
- **It is the only code that creates a use case implementation.** It has two callers: the component API, which passes the real gateways, and the use case tests, which pass fakes.
- **It imports only the public and private sides of its own component's use cases.** It never imports a feature's `main/` folder, the component API or an npm package, so no code that reaches the outside world comes with it into the tests.

## Dependencies

- **The public side** imports nothing from this project. It does not import `domain`: its types are plain data, so no Entity or Value Object can travel to the presentation inside them.
- **The private side** imports the public side and its own component's `domain` folder.
- **Both use only what the language itself offers to compute.** No npm package, no `node:` module.
- **Neither knows the request it runs in.** No input port method and no gateway method takes an `AbortSignal` or an object of the HTTP library. A gateway implementation that has to wait on the outside world receives the signal of the request when it is built, in the main layer, so the use case never sees it.

Neither imports the builder, the component API, a feature's `main/` folder, the presentation, the delivery folder, another feature or another component. Globals need no import, so they are named here: neither touches `process`, `console`, `fetch` or timers. If two features or two components seem to need the same code, raise it with the user before importing across them.

A use case never calls another component, not even through its input port. When a feature needs what another component decides, the presentation's controller is passed both input ports and calls them in order; the presentation-layer rule describes it. What this use case needs from the other one arrives in its input data, as plain values.

## Results and errors

- **A successful run hands its output to the output port**, once, and the promise resolves.
- **A refusal is a thrown error**, so the promise rejects. Broken validation, access or authorisation rules each have an exported error class on the public side, so the presentation can tell them apart with `instanceof`. A validation error lists everything wrong with the input, not only the first problem.
- **A failure of the outside world** (a gateway whose promise rejected) is thrown again, wrapped: `new Error("...", { cause })`.
- When the use case throws, it has not handed an output to the output port.
- **Every promise is awaited.** A gateway call left without `await` fails where nothing catches it.

## Validation and business rules

- **Validation happens here.** The use case builds Value Objects and Entities by calling the domain constructors with the input data, and catches the domain errors they throw. Whether the input is accepted is decided in this layer and nowhere else.
- **Access and authorisation are decided here too.** Who is asking arrives in the input data as plain values; what they may do is this layer's rule.
- **A use case that is only for an identified caller checks the caller itself.** The caller's identifier is a field of its input data. The use case builds a Value Object from it, as it does for any other input, and throws an access error when the identifier is empty or not valid. It does not rely on the controller having stopped at an earlier refusal: the rule is this use case's, and it is tested here.
- **Do not reach outside directly.** The clock, generated IDs and configuration arrive through a gateway or an argument of `create`. A direct call such as `Date.now()`, `new Date()` or `crypto.randomUUID()` hides a dependency and makes the rule untestable.
- **Do not log.** Report what happened through the output or the thrown error.

## Data that crosses the boundaries

- **Towards the presentation**: the input and output types and the error classes hold only strings, numbers, booleans, `Date`s and arrays of those.
- **Towards the gateways**: gateway methods may take and return domain types. Their implementations need them to store and rebuild Entities.
- **In both directions**: no wire or storage vocabulary. No field names of a lockfile or of an advisory API, no HTTP status codes, no URLs. A field that failed validation is identified in the feature's own terms; the presentation maps it to the name the client used.

## How to shape a gateway

Name it and its methods after what the use case needs (`advisoriesFor(name)`), not after how the outside works (`queryOsv`). Keep each one small. When the use case relies on a guarantee, such as getting every advisory for a package or a rejection and never part of the list, state it in the interface comment: it is a contract the implementation must honour.

## Tests

Each feature has one `tests/` folder on its private side, `src/components/<component>/internal/<feature>/tests/`. The `*.test.ts` files go there, not beside the code.

- **The tests import only `index.ts` files**: the builder's, the public side's, the private side's for the gateway interfaces the fakes implement, and `domain`'s where a gateway method names one of its types.
- **The input port returned by the input port builder is the only entry point.** Pass the builder fakes for the gateways and test behaviour through the port it returns. Do not test the implementation, one of its methods, a domain constructor or a helper on its own. Do not call the private side's `create` directly, and do not go through the component API, which would bring in the real infrastructure.
- **A fake is a hand-written gateway that really works, in memory**, such as an advisory source that answers from a list it was given. Fakes live in the `tests/` folder and can be told to fail, to exercise the path where a gateway rejects.
- **Pass an output port that keeps the output it receives**, so the test can read it.
- **Assert on what the use case reports**: the output, and the errors thrown for the validation, access and authorisation rules. Do not assert on what a fake holds. The fake is there so the use case can run; it is not the subject of the test.
- **These are also the tests of the domain.** The domain layer has no tests of its own, so every rule of an Entity or a Value Object needs a case here that obeys it and one that breaks it.
- **A fake speaks the domain, not the wire.** The saved OSV responses in `test/fixtures/` are not read here: a fake that parsed them would repeat the gateway implementation. To reproduce a bug seen on a real advisory, build that advisory in the fake with the domain constructors, from the real values.
- They use no network and no HTTP.
