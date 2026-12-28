# Circuit replication benchmark

Can a textbook circuit be drawn again as it is? Each case holds the netlist an author would write from a picture and,
written separately in the picture's own terms, what the picture shows: which side of which part is wired to what, the
rows and columns of parts, labels, polarities and arrows. `judge.mjs` reads the finished SVG only and imports nothing
from Kinetra.

```sh
node --experimental-strip-types --import ./scripts/_register.mjs benchmarks/circuits/run.mjs --out out/circuits
```

`--only text` picks cases, `--json file` writes the scores, `--engine <checkout>` scores another version of Kinetra with
each netlist cut down to what that version accepts.

| Score | Meaning |
| --- | --- |
| topology | 1 when every terminal is joined to exactly the right others and nothing is missing or added |
| polarity | share of polarity marks, arrows, mesh loops and winding dots that point the right way |
| arrangement | share of "left of", "above" and "same column" relations that hold |
| labels | share of labels printed, each nearest to its own part |
| clean | share of figures without text on wires, symbols or text, wires through symbols, or loose ends |

Before (engine at 364e7e6) and after:

| Category | Circuits | Drawn | Topology | Polarity | Arrangement | Labels | Clean |
| --- | --- | --- | --- | --- | --- | --- | --- |
| dc | 18 | 15 → 18 | 72.2% → 100.0% | 67.0% → 100.0% | 76.3% → 100.0% | 76.2% → 100.0% | 77.8% → 100.0% |
| bridges | 7 | 6 → 7 | 28.6% → 100.0% | 82.9% → 100.0% | 54.0% → 100.0% | 82.1% → 100.0% | 57.1% → 100.0% |
| two-ports | 6 | 3 → 6 | 16.7% → 100.0% | 41.7% → 100.0% | 21.6% → 100.0% | 40.5% → 100.0% | 16.7% → 100.0% |
| op-amps | 12 | 0 → 12 | 0.0% → 100.0% | 0.0% → 100.0% | 0.0% → 100.0% | 0.0% → 100.0% | 0.0% → 100.0% |
| transistors | 12 | 0 → 12 | 0.0% → 100.0% | 0.0% → 100.0% | 0.0% → 100.0% | 0.0% → 100.0% | 0.0% → 100.0% |
| digital | 10 | 0 → 10 | 0.0% → 100.0% | 0.0% → 100.0% | 0.0% → 100.0% | 0.0% → 100.0% | 0.0% → 100.0% |
| rectifiers | 7 | 4 → 7 | 28.6% → 100.0% | 50.0% → 100.0% | 47.3% → 100.0% | 57.1% → 100.0% | 42.9% → 100.0% |
| filters | 6 | 5 → 6 | 50.0% → 100.0% | 66.7% → 100.0% | 58.8% → 100.0% | 66.7% → 100.0% | 66.7% → 100.0% |
| transformers | 4 | 1 → 4 | 0.0% → 100.0% | 25.0% → 100.0% | 13.0% → 100.0% | 25.0% → 100.0% | 0.0% → 100.0% |
| three-phase | 4 | 1 → 4 | 0.0% → 100.0% | 25.0% → 100.0% | 8.3% → 100.0% | 18.8% → 100.0% | 0.0% → 100.0% |
| exam | 9 | 8 → 9 | 55.6% → 100.0% | 77.8% → 100.0% | 66.4% → 100.0% | 78.9% → 100.0% | 55.6% → 100.0% |
| all | 95 | 43 → 95 | 27.4% → 100.0% | 38.8% → 100.0% | 34.2% → 100.0% | 40.8% → 100.0% | 32.6% → 100.0% |

The netlists are correct by construction, so this measures drawing, not how well a model reads a picture. The cases
were also used while building the engine; `packages/core/test/circuit/replication.test.ts` adds shifted positions and
runs without any positions.
