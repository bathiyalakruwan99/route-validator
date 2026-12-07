# Interview guide

## 1. What problem does route-validator solve?

It checks logistics test data and reports which rules fail. `validate` checks a standalone route, `lifecycle`
checks a trip's event log, and `plan` checks optimizer output against its source orders, vehicles and locations.

[Project overview](README.md#route-validator) &Acirc;&middot; [Optimizer input contract](docs/plan-rules.md)

## 2. How is the optimizer validator structured?

The loader checks the four JSON files before the validator runs the plan rules. The validator indexes reference data
by ID, reconciles orders across the whole plan, and checks operational constraints along each route. The CLI uses the
same analysis to produce text, JSON or HTML.

[Input loader](src/plan/load.ts#L148) &Acirc;&middot; [Plan analysis](src/plan/validate.ts#L201)
&Acirc;&middot; [CLI reporting](src/plan-cli.ts#L33)

## 3. What is the trickiest optimizer rule?

I would pick order reconciliation because matching the optimizer's totals can still leave an order unaccounted for.
An assigned order needs exactly one pickup followed by one delivery on the same route and no unassigned entry.
An unassigned order needs no stops and exactly one entry with a recognized reason. The validator compares both
recomputed counts with the optimizer's totals and checks that their sum covers every source order.

[Reconciliation rule](docs/plan-rules.md#L26) &Acirc;&middot; [Implementation](src/plan/validate.ts#L81)
&Acirc;&middot; [Missing-order regression](test/plan-rules.test.ts#L115)

## 4. How do you handle late or duplicate trip events?

The validator scans events in log order so it can flag timestamps that go backwards and keep the first event for each
ID within a trip. It then applies the retained events in timestamp order, preserving log order for ties. An illegal
transition leaves the previous state in place.

[Event processing](src/lifecycle.ts#L118) &Acirc;&middot; [Replay and transition tests](test/lifecycle.test.ts#L69)

## 5. How do you verify the rules and reports?

The 141 tests include rule and boundary checks, plus CLI tests that run the samples and assert their outcomes.
The flawed optimizer sample must emit all 24 documented rule IDs, and its JSON findings are checked against the
documented codes. The standalone route test pins the invalid sample's three violations and their order.

[Test suite](README.md#tests) &Acirc;&middot; [Optimizer CLI assertions](test/plan-cli.test.ts#L25)
&Acirc;&middot; [Expected route violations](test/validate.test.ts#L12)

## 6. How do callers distinguish findings from a failed run?

The commands use exit 0 for valid input, exit 1 for rule violations and exit 2 for invocation or input errors.
The `plan` command also returns exit 2 when it cannot write the requested HTML report.

[Route CLI](src/cli.ts#L16) &Acirc;&middot; [Lifecycle CLI](src/lifecycle-cli.ts#L24)
&Acirc;&middot; [Report write failure test](test/plan-cli.test.ts#L124)

## 7. How do you run it locally?

With Node.js 22.13 or later, run `npm ci` and then `npm test`, which builds the TypeScript and runs the tests.
Try `npm run validate -- samples/route-valid.json` or `npm run lifecycle -- samples/trips-valid.json`.
For optimizer output, run `npm run plan -- samples/plan/clean`.

[Package scripts](package.json#L6) &Acirc;&middot; [Route quick start](README.md#quick-start)
&Acirc;&middot; [Lifecycle examples](README.md#trip-lifecycle-check)
&Acirc;&middot; [Plan examples](README.md#plan-validation)

## 8. What can the validator tell you about a real route?

It checks the supplied plan against written rules and leaves route generation and optimization to the planner.
Standalone travel-time checks require a supplied distance matrix. The optimizer distance check uses haversine
distances between coordinates, so it cannot establish actual road mileage.

[Documented scope](README.md#limitations) &Acirc;&middot; [Optimizer distance rule](docs/plan-rules.md#L40)

## 9. What would you do next?

I would add explicit optimizer sample checks to the CI workflow alongside the route and lifecycle checks.
I would use the same expectations as the optimizer CLI tests: exit 0 for the clean sample and exit 1 for the flawed
sample. That would exercise the documented `npm run plan` invocation in CI as well as the compiled CLI in the suite.

[Current workflow](.github/workflows/tests.yml#L21) &Acirc;&middot; [Optimizer sample tests](test/plan-cli.test.ts#L30)
