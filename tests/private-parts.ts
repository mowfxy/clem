// Runs the real code of functions and components a file keeps to itself (not exported), so their behaviour can be tested
// without changing the app. The named declarations are taken from the file with every declaration of that file they use
// and the imports those need, then bundled as they are. Nothing else in the file runs: no window, no app start.
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { createRequire } from "node:module";
import { build } from "esbuild";
import ts from "typescript";

/** The top-level declarations `names` of a source file, ready to call. */
export async function privateParts<T extends Record<string, unknown>>(file: string, names: (keyof T & string)[]): Promise<T> {
  const text = await readFile(file, "utf8"), source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const declared = new Map<string, ts.Statement>(), imported = new Map<string, ts.ImportDeclaration>();
  const bound = (n: ts.BindingName): string[] => ts.isIdentifier(n) ? [n.text] : n.elements.flatMap((e) => ts.isOmittedExpression(e) ? [] : bound(e.name));
  for (const s of source.statements) {
    if (ts.isImportDeclaration(s)) {
      const c = s.importClause, b = c?.namedBindings;
      if (c?.name) imported.set(c.name.text, s);
      if (b) for (const n of ts.isNamespaceImport(b) ? [b] : b.elements) imported.set(n.name.text, s);
    } else if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) for (const n of bound(d.name)) declared.set(n, s);
    else if ((ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s) || ts.isEnumDeclaration(s)) && s.name) declared.set(s.name.text, s);
  }
  const used = new Set<ts.Statement>(), want: string[] = [...names];
  for (const n of names) if (!declared.has(n)) throw Error(`${file} no longer declares ${n}: point this test at where it went.`);
  while (want.length) {
    const s = declared.get(want.pop()!);
    if (!s || used.has(s)) continue;
    used.add(s);
    const walk = (n: ts.Node): void => { if (ts.isIdentifier(n) && !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n)) { want.push(n.text); const i = imported.get(n.text); if (i) used.add(i); } n.forEachChild(walk); };
    walk(s);
  }
  const kept = source.statements.filter((s) => used.has(s)).map((s) => s.getText(source)).join("\n");
  const exported = names.filter((n) => !new RegExp(`export\\s+(?:default\\s+)?(?:async\\s+)?(?:const|let|function|class)\\s+${n}\\b`).test(kept));
  const out = await build({
    stdin: { contents: kept + (exported.length ? `\nexport { ${exported.join(", ")} };` : ""), resolveDir: dirname(resolve(file)), sourcefile: file, loader: file.endsWith("x") ? "tsx" : "ts" },
    bundle: true, write: false, platform: "node", format: "cjs", jsx: "automatic", logLevel: "silent",
    // One React for the test and the component.
    external: ["react", "react-dom", "react/jsx-runtime", "electron"],
    loader: { ".css": "empty", ".svg": "dataurl", ".png": "dataurl", ".woff2": "empty" }, define: { "import.meta.env.DEV": "false", "import.meta.env.BASE_URL": '"/"' },
  });
  const module = { exports: {} as T };
  new Function("module", "exports", "require", out.outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
  return module.exports;
}
