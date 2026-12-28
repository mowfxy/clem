import { useTextEngine, type TextEngine } from "../core/figure-text";
// The one line that turns on Kinetra's text module: import "…/toolkit/formula" here once it is vendored (or export its
// functions from toolkit/index). Until then nothing is found, and Clem sets every label itself.
import * as kinetraText from "../vendor/kinetra/packages/core/src/toolkit/index";

const found = kinetraText as unknown as Partial<TextEngine>;
if (found.typesetText && found.isStructured && found.textMetrics && found.finishText) useTextEngine(found as TextEngine);
