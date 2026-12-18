// نسخة تجريبية كاملة تعمل في المتصفح بلا خادم. ابنِ الخادم أولًا (npm run build في server).
import { build } from 'esbuild';
import { copyFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const out = here('../demo-dist/');
mkdirSync(out, { recursive: true });
const swap = {
  name: 'swap',
  setup(b) {
    b.onResolve({ filter: /^@nestjs\// }, () => ({ path: here('nest.ts') }));
    b.onResolve({ filter: /^node:crypto$/ }, () => ({ path: here('crypto.ts') }));
    b.onResolve({ filter: /^\.\/(db|config)$/ }, (a) => (a.importer.includes('/server/dist/') ? { path: here(a.path === './db' ? 'db.ts' : 'config.ts') } : undefined));
    b.onResolve({ filter: /^(reflect-metadata|class-validator|class-transformer)$/ }, (a) => (a.pluginData ? undefined : b.resolve(a.path, { kind: 'require-call', /* نسخة واحدة للطرفين */ resolveDir: here('../../server'), pluginData: 1 })));
  },
};
await build({
  entryPoints: [here('main.ts')], bundle: true, minify: true, target: 'es2021', format: 'iife', outfile: `${out}app.js`, assetNames: '[name]',
  loader: { '.woff2': 'file', '.woff': 'empty', '.sql': 'text' }, define: { 'process.env.NODE_ENV': '"production"', global: 'globalThis', 'import.meta.url': '"https://demo.invalid/"' },
  external: ['fs', 'path', 'url', 'module', 'node:*'].filter((x) => x !== 'node:*'), plugins: [swap], jsx: 'automatic', logLevel: 'info',
});
const pg = here('../node_modules/@electric-sql/pglite/dist/');
copyFileSync(`${pg}pglite.wasm`, `${out}pglite.wasm`);
// ملفات النظام الأولى للقاعدة، داخل JSON لأن الصفحة لا تخدم الامتداد .data
writeFileSync(`${out}pglite-files.json`, JSON.stringify(readFileSync(`${pg}pglite.data`).toString('base64')));
const sizes = { 'pglite.wasm': statSync(`${out}pglite.wasm`).size, 'pglite-files.json': statSync(`${out}pglite-files.json`).size };
writeFileSync(`${out}index.html`, `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<title>تجربة المنصة الصحية</title>
<meta name="claude:search" content="Working Arabic and French demo of a health platform with sample data. Switch between patient, doctor, secretary, pharmacy, laboratory and admin accounts; book appointments, approve access to a medical file, prescribe, dispense with QR codes and return lab results. White and indigo clinic app, e-prescription and medical record prototype.">
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="app.css">
</head>
<body>
<div id="boot" class="hero" style="min-height:100vh" data-sizes='${JSON.stringify(sizes)}'><div class="narrow"><h1>المنصة الصحية</h1>
<p id="say">نحضّر التجربة على هاتفك. المرة الأولى تحتاج إلى تنزيل نحو ${Math.round((sizes['pglite.wasm'] + sizes['pglite-files.json']) / 1048576)} ميغابايت.</p>
<div style="height:10px;border-radius:5px;background:#5a4ec4;overflow:hidden"><div id="bar" style="height:100%;width:0;background:#fff"></div></div>
<p>كل الأسماء وهمية. لا تكتب بيانات مرضى حقيقيين.</p></div></div>
<div id="root"></div>
<script src="app.js"></script>
</body>
</html>
`);
