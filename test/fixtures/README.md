# Fixtures

## `osv/`

Responses of `POST https://api.osv.dev/v1/query` for one npm package, asked by name with no version, saved as they were received on 2027-01-01. The file is named after the package. Don't edit them: save a new one instead.

```sh
curl -s -X POST https://api.osv.dev/v1/query -d '{"package":{"name":"lodash","ecosystem":"npm"}}' -o test/fixtures/osv/lodash.json
```

A file named after a package and a version, such as `lodash@4.17.11.json`, is the response to the same question asked with that version: OSV.dev's own verdict on it.

```sh
curl -s -X POST https://api.osv.dev/v1/query -d '{"version":"4.17.11","package":{"name":"lodash","ecosystem":"npm"}}' -o test/fixtures/osv/lodash@4.17.11.json
```

The expected results in `test/integration/` for these packages are what OSV.dev itself answered, on the same day, when asked with the version.

## `lists/`

Lists of package versions to compare, in the format of `canary/packages.json`. `empty.json` keeps the comparison from asking anything in the tests that are not about it.

## `lockfiles/`

Written by hand, in the layout npm gives a `package-lock.json` of lockfile version 3. `sample-app.json` holds the cases the scan must tell apart: the project itself, a linked local package, the same package in two versions, the same version in two places, and a package with no advisory.
