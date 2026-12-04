// Only the scripted reliability cases (scripts/bench-ai/reliability.ts), printed.
import { reliabilityCases } from "./reliability.ts";
console.table(await reliabilityCases(process.argv[2]));
