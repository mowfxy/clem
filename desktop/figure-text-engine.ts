import { useTextEngine, type TextEngine } from "../core/figure-text";
// Kinetra's text module sets fractions, roots and accents; without its functions Clem sets every label itself.
import * as kinetraText from "../vendor/kinetra/packages/core/src/toolkit/formula";

const found = kinetraText as unknown as Partial<TextEngine>;
if (found.typesetText && found.isStructured && found.textMetrics && found.finishText) useTextEngine(found as TextEngine);
