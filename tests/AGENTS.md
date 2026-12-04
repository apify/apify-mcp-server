<!-- agents-scope: tests -->
# Testing

↑ [Root](../AGENTS.md)

- Before writing or editing a unit test, read [UNIT_TESTING_GUIDE.md](./UNIT_TESTING_GUIDE.md).
- Pick the smallest layer that gives confidence (table: [DEVELOPMENT.md](../DEVELOPMENT.md#testing)). A parser change may need only unit tests; a change to a tool's API calls needs an integration case too; a tool description change may need an eval case.
- An integration case goes in the matching array in `test_kit/cases/*.cases.ts`. Set `isDeploymentTest: true` only when the case is worth running against the hosted server's staging and production deploys on every release.
