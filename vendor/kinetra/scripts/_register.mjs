import { registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
// What ts-loader.mjs does (a relative ".js" import finds its ".ts" file), on the thread itself: module.register() is deprecated.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('.') && specifier.endsWith('.js') && context.parentURL?.startsWith('file:')) {
      const ts = specifier.replace(/\.js$/, '.ts');
      if (existsSync(fileURLToPath(new URL(ts, context.parentURL)))) return nextResolve(ts, context);
    }
    return nextResolve(specifier, context);
  },
});
