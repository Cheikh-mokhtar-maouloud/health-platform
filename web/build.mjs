// يبني الواجهة داخل server/public ليخدمها الخادم نفسه
import { build } from 'esbuild';
import { cpSync } from 'node:fs';

const out = new URL('../server/public/', import.meta.url).pathname;
await build({
  entryPoints: ['src/main.tsx'],
  bundle: true,
  minify: true,
  target: 'es2020',
  outdir: `${out}app`,
  entryNames: 'app',
  assetNames: '[name]',
  loader: { '.woff2': 'file', '.woff': 'empty' },
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'info',
});
cpSync('static', out, { recursive: true });
