---
paths:
  - "src/presentation/**"
---

# Presentation layer

The service follows Clean Architecture in four layers: main, presentation, use case, domain. Source-code dependencies only point inward. This layer stands between the delivery folder and the use case and protects the inner layers from the outside, in both directions: nothing shaped by the wire format gets in, and no Entity or Value Object gets out.

## Where it lives

In its own top-level folder, `src/presentation/`, beside `src/delivery/` and `src/components/`. It is not inside the component folders under `src/components/`.

Inside it, the path is `<component>/<feature>/<type-of-interface>/`:

```
src/presentation/
└── vulnerability-checking/      component
    └── lockfile-scan/           feature
        └── web/                 type of interface
            └── tests/           the tests of this interface
```

- **Component and feature folders** carry the same names as under `src/components/`, so `src/presentation/vulnerability-checking/lockfile-scan/` presents the use case in `src/components/vulnerability-checking/lockfile-scan/ScanLockfileUseCase/`. They are lowercase with hyphens and contain no files of their own.
- **The type-of-interface folder** holds the whole presentation layer for that one interface of that feature, with its tests in a `tests/` folder inside it. Its name is lowercase and one word (`web`). Its `index.ts` is the only file other folders import, and it is imported as a namespace named after the feature and the interface: `lockfileScanWeb`.
- **Another way of reaching the same feature** (a command line, a scheduled job) is a sibling folder beside `web/`: `cli/` for a command, `schedule/` for a timer. A feature reached only that way has only those folders. Sibling interfaces do not import each other.

## What belongs here

For a `web` interface:

- **A request DTO and a response DTO**, declared by this folder as `RequestDTO` and `ResponseDTO`. They are the only types the router in the delivery folder uses to talk to the feature. They are not called `Request` and `Response`: those names already belong to global types, which TypeScript would silently use wherever an import is missing.
- **The controller**, the way in: one exported function, named after the use case (`scanLockfile`). It takes the feature's input port and the request DTO, in that order; a feature that needs another component takes that component's input port too (below). It builds the use case input, calls the input port with that input and a presenter as the output port, and returns the response DTO the presenter produced.
- **The presenter**, the way out. It implements the feature's output port and turns what the use case reports, its output or the error it threw, into the response DTO.
- **The translation** between the two worlds: wire names and encodings on one side, the use case's input, output and errors on the other.

```ts
export async function scanLockfile(
  scanLockfileInputPort: scanLockfileUseCase.InputPort,
  request: RequestDTO,
): Promise<ResponseDTO>
```

The controller is a function, not a class. The input port is passed to it with every call, so it holds nothing between one call and the next, and there is nothing to build at startup. Do not add a `Controller` class to keep the input port.

The controller awaits the input port inside a `try`, and whatever is caught goes to the presenter. Its own promise does not reject because a use case refused or failed: every outcome leaves as a response DTO.

Nothing of the request other than the request DTO appears in this layer: no `AbortSignal` and no object of the HTTP library. The controller does not take one and the input port does not accept one. The signal of a request travels inside the request-scoped infrastructure, from the feature router to the gateway implementations, and the main-layer rule describes it.

The controller creates a new presenter for every call. Requests overlap, so a presenter shared between calls would mix their results.

Other types of interface have the same two roles, one translating in and calling the input port, one implementing the output port, even where other names suit them better.

## A feature that needs another component

A feature can need what a use case of another component decides: who is asking, for example, may be decided by one component and needed by features of the others. The two components meet in the controller and nowhere further in. A use case never calls another component, and the feature's router does not call one input port to feed another.

- **The controller is passed every input port it calls.** The feature's own comes first, then one for each use case of another component, then the request DTO. Each parameter is named after its use case, with `InputPort` at the end. The feature's router gets each one from the API of the component that owns it.
- **The controller calls them in the order the feature needs**, each with the input it builds for it and with a presenter as its output port. What one use case handed to its output port can fill the input of the next: both are plain data.
- **A refusal ends the call.** When an input port throws, the controller calls none of the input ports after it, and the presenter turns that error into the response. The feature's own input port is never called.
- **The controller still does not judge.** Each rule is decided by the use case that owns it. The controller keeps the order and stops at the first refusal, nothing more.
- **This folder implements the output port of every use case it calls**, and decides how each outcome is written on its own interface. The presentation of the other component's feature is not imported for that.

## Dependencies

This folder imports the public side of the use case it presents, such as `src/components/vulnerability-checking/lockfile-scan/ScanLockfileUseCase`, for the input port, the output port, the input and output data and the error classes. When its controller is passed the input port of a use case of another component, it imports the public side of that use case too, for the same things. Beyond that it uses only what the language itself offers to compute, such as `JSON`, `URLSearchParams` and `String`.

It does not import:

- **Anything under a component's `internal/` folder**: the domain, the gateways, the use case implementation, the input port builder, the gateway implementations. The linter refuses these imports from here. If a domain type seems necessary, the use case output is missing a field: add it there.
- **A component API**, its own component's or another's. The controller depends on input port interfaces only. The feature's router gets each input port from the API of its component for every request and passes it to the controller.
- **The delivery folder**, the presentation of another feature, or an npm package.
- **A use case its controller is not passed the input port of.** Another feature of the same component is not reached this way: if one seems needed, raise it with the user.
- **Anything that performs I/O or belongs to a delivery library**: a `node:` module, the HTTP framework, a metrics or logging library. The globals `process`, `console`, `fetch` and timers are not used here either.

## The DTOs

- **Plain data only.** Fields are strings, numbers, booleans, `Uint8Array`s, and arrays or records of those. No domain type, no use case type, no library type.
- **The request DTO carries what arrived, as it arrived.** Everything in it is untrusted text from the outside.
- **The response DTO is ready to be written.** The router should have nothing left to decide, only values to copy. For `web` that means the status code, the headers and the body, as plain values. For `cli` it means the text to print and the exit code. For `schedule` it means what to log and the metrics to expose, each as a name, its labels and its value.
- **Headers are a record from name to value**, `Record<string, string>`.

## Translate, do not judge

This layer knows the protocol of its interface. For `web`: the names of the fields and of the query parameters, how a lockfile is laid out inside the body, the shape of the JSON answer and of the JSON error body, which status answers which outcome. For `cli`: the arguments of the command, the lines it prints, which exit code answers which outcome. For `schedule`: the names and labels of the metrics, and which outcome writes which of them. Those names are a contract with whoever reads the metrics (the alert rules in `grafana/`), as a field name is a contract with a client. The delivery folder knows the library that speaks the protocol.

An exit code of `0` is an answer like any other, and it is given only for the outcome it names. A use case that failed, or that could not finish its work, is never presented with `0`.

Deciding whether a request is acceptable or allowed is the use case's job. The controller only changes the shape of what arrived. When something arrives that cannot even be reshaped, pass that fact to the use case instead of answering directly, because what happens to an input that cannot be read is a business rule (a package whose version cannot be read, for example, is reported `unknown`, never left out).

Leaving something out is judging too. The controller does not drop the entry of the project itself or a linked package because the checker skips them. It says what each entry is, as a plain value in the use case input, and the domain decides that it is not checked. What belongs here is only the spelling: that npm writes the project itself as the `""` entry and a local package as `link: true`.

On the way out, the use case reports a refusal as an error of one of its own classes: validation, access or authorisation. The presenter tells them apart with `instanceof` and turns each into what the client reads, including the wire name of a field that failed validation (`packages["node_modules/left-pad"].version`).

Do not log here. Put what the delivery folder needs to log in the response DTO.

## What it exposes

`index.ts` exports the two DTO types and the controller function. Keep the presenter and the translation helpers out of it.

## Tests

Each type-of-interface folder has its own `tests/` folder, for example `src/presentation/vulnerability-checking/lockfile-scan/web/tests/`. The `*.test.ts` files go there, not beside the code.

- **The tests import the interface folder's `index.ts`** and use only what it exports: the DTOs and the controller function.
- **The controller is the only entry point.** The presenter and the translation helpers are exercised through it and get no test of their own.
- **Every input port is replaced by a stub or a spy**, hand-written, and passed to the controller as that input port argument: the feature's own and, where the controller takes one, the other component's. A stub does what the test case tells it; a spy also records the use case input it receives. Neither has logic of its own. Do not write a fake here: a working stand-in for the use case would repeat business rules inside the presentation's tests.
- **The double behaves as a proper input port would**, so the controller is tested as if it had been given the real one. On success it hands one output to the output port and its promise resolves. On a refusal it throws one of the use case's own error classes and hands the output port no output.
- **Each test checks both directions.** It builds a request DTO and calls the controller, then checks the input the spy recorded, to see how the use case input was filled, and the response DTO, to see how the output or the error was presented.
- **With several input ports, the order is tested here.** When the double of an earlier input port refuses, the test checks the response and that the spy of the feature's own input port was never called.
- They use no HTTP server and no network.
