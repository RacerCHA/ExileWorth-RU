import { build } from 'esbuild';
import { fileURLToPath, URL } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../apps/decky/', import.meta.url));
// Same global dependencies as @decky/rollup. One ESM entry, no second React
// instance, no node builtins, and no dynamic imports inside Steam's WebView.
const globals = {
  react: 'SP_REACT',
  'react-dom': 'SP_REACTDOM',
  'react/jsx-runtime': 'SP_JSX',
  '@decky/ui': 'DFL',
};
const result = await build({
  absWorkingDir: root,
  entryPoints: ['src/index.tsx'],
  outfile: 'dist/index.js',
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'chrome110',
  charset: 'utf8',
  minifySyntax: true,
  metafile: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [
    {
      name: 'decky-globals',
      setup(builder) {
        builder.onResolve({ filter: /^@decky\/manifest$/ }, () => ({
          path: join(root, 'plugin.json'),
        }));
        builder.onResolve(
          { filter: /^(react|react\/jsx-runtime|react-dom|@decky\/ui)$/ },
          ({ path }) => ({ path, namespace: 'decky' }),
        );
        builder.onLoad({ filter: /.*/, namespace: 'decky' }, ({ path }) => ({
          contents: 'module.exports = ' + globals[path] + ';',
          loader: 'js',
        }));
      },
    },
  ],
});
const output = result.metafile.outputs['dist/index.js'];
if (!output.exports.includes('default') || output.imports.length)
  throw new Error('Decky must load a self-contained ESM plugin.');
