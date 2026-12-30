# 3D graphs

`renderSurfaceSvg` draws z = f(x, y), or a parametric surface, as a lit solid in a numbered box. The surface is coloured by height (or in one colour you give), a fine mesh shows its shape, and curves and points behind it are dashed or drawn as open rings.

![Four surfaces drawn by Kinetra](assets/surface-graphs.png)

```ts
import { parseExpr, renderSurfaceSvg } from "@kinetra/core";

const svg = renderSurfaceSvg({
  title: "z = sin x cos y",
  surfaces: [{ z: parseExpr("sin(x)*cos(y)"), ranges: [[-3, 3], [-3, 3]] }],
  points: [{ at: [1.57, 0, 1], label: "maximum" }],
});
```

- **Parametric surfaces:** give `x`, `y` and `z` as expressions, and name the two variables in `vars`. Set `equal: true` so a sphere looks round.
- **Edges and poles:** a surface that stops existing, such as √(4 − x² − y²), ends in a smooth rim. A pole, such as 1/(x² + y²), is cut at the top of the box and does not decide the scale; `zRange` sets it by hand.
- **Errors:** an empty range, or a surface with no real values, throws instead of returning a blank box.
- `renderPlotSvg` draws the `surface3d` plot type through the same code.

A live viewer can share the look: `packages/core/src/graph/surface.ts` imports nothing, and exports the box (`axisBox`), the height colours (`heightRamp`), the sampling (`sampleSurface`) and the still drawing (`stillGraph`), which writes to any pen.
