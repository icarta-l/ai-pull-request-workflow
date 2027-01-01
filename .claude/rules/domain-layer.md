---
paths:
  - "src/components/*/internal/domain/**"
---

# Domain layer

The service follows Clean Architecture in four layers: main, presentation, use case, domain. Source-code dependencies only point inward, and this is the innermost layer. It holds the Entities and Value Objects of a component: the part that stays the same if the delivery mechanism, the source of the advisories or the wire format are replaced.

## Where it lives

`src/components/<component>/internal/domain/`, one folder named `domain` per component, for example `src/components/vulnerability-checking/internal/domain/`. It sits beside the feature folders, not inside one, because every feature of the component shares it.

It is under the component's `internal/` folder so that it is closed to everything outside the component: the presentation, the delivery folder and the other components do not import an Entity or a Value Object. TypeScript would allow the import, so the ESLint configuration is what refuses it, and `npm run lint` fails if they try. Inside the component, it is used by the private side of the use cases, by the gateway implementations and by the use case tests.

## What belongs here

- **Value Objects**: a value together with the rule that makes it valid, such as a package name, a version, a range of affected versions or a verdict.
- **Entities**: what the component is about, built out of Value Objects, such as an advisory with the ranges it affects.

Nothing else. Ports, gateway interfaces, input and output data, and DTOs belong to the layers outside this one.

## Dependencies

This folder has no `import` that leaves it. It uses only what the language itself offers to compute: `String`, `RegExp`, `Math`, `Map`, `Set`, arrays, and `Date` values it is handed.

It does not import any other folder of this project, any npm package or any `node:` module. Globals need no import, so they are named here: it does not touch `process`, `console`, `fetch`, timers, the current time (`Date.now()`, `new Date()` with no argument) or randomness. Nothing here is `async` or returns a `Promise`, and nothing takes an `AbortSignal`: nothing here waits or calls out.

## How to write a Value Object

```ts
export class PackageName {
  readonly #value: string;

  constructor(raw: string) {
    if (!packageNamePattern.test(raw)) {
      throw new PackageNameFormatError();
    }
    this.#value = raw;
  }

  toString(): string {
    return this.#value;
  }

  equals(other: PackageName): boolean {
    return this.#value === other.#value;
  }
}
```

The names are only an example; the shape is what matters:

- **The constructor is the only way in.** State is private (`#value`), so a Value Object that exists is valid and no other layer checks it again. This is where the definition of "valid" lives; the use case is where validation is run, by calling these constructors.
- **Immutable.** `readonly` fields, no setters, no method that changes the object, and a different value means building a new one.
- **Equal by value.** Two objects are never `===` because they hold the same value, so give the class an `equals` method and never compare Value Objects with `===`.
- TypeScript cannot stop a type assertion (`raw as unknown as PackageName`) or an `any` from producing something that was never validated. Never use either to obtain a domain type.

## How to write an Entity

An Entity is built by a constructor that takes Value Objects, not raw strings and numbers. Its constructor enforces the rules that involve more than one of its values, for example that a range of affected versions always says where it starts.

A rule belongs in this layer when it is true of the value or the entity in itself, whichever feature created it. A rule about what one feature accepts, in which order things happen, or what is reported when an input is rejected belongs to the use case.

A rule about what the checker leaves out is a rule of this layer, and it is written here together with its reason, in the domain's own terms: the project being scanned is not one of its own dependencies; a package that lives in a local folder is not a published package. Code that skips something without the domain saying why is in the wrong layer.

## What this layer does not know

How values arrive and where they go. That means no field names of a lockfile or of an advisory API (`node_modules/...`, `link: true`, `next_page_token`), no JSON shapes, no HTTP status codes. The same advisory is read from OSV.dev today and may come from another source tomorrow.

The domain knows what a thing is, not how a file spells it. That a package is a local one is a fact the domain reasons about; that npm writes it `link: true` is not. The presentation maps the spelling to a plain value, the use case hands that value to a domain constructor, and the domain decides what follows from it.

Errors follow the same rule: they name the broken rule in the domain's own terms, as exported classes that extend `Error`, which the use case recognises with `instanceof`. The outer layers decide how to phrase them for whoever sent the data.

## What it exposes

The folder's `index.ts` is the only file the rest of the component imports. It exports the classes and the error classes; the accessors outer layers need are public methods of those classes. Keep patterns, limits and helpers out of `index.ts`.

## Tests

The domain has no tests of its own, and no `*.test.ts` file goes in this folder. It is tested through the use case tests in `src/components/<component>/internal/<feature>/tests/`: the use case builds the Entities and Value Objects, so every rule written here is exercised by a use case test that sends in an input which obeys or breaks it.

A new domain rule therefore starts as a failing use case test. If no use case test can reach a rule, no feature needs it yet: do not write it.
