'use strict';
const fs = require('node:fs'), path = require('node:path'), { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
function walk(directory) {
  return fs.readdirSync(path.join(root, directory), { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? walk(directory + '/' + entry.name) : [directory + '/' + entry.name]);
}
for (const file of [...walk('src'), ...walk('bin'), ...walk('public'), ...walk('scripts')].filter((file) => file.endsWith('.js'))) {
  const result = spawnSync(process.execPath, ['--check', path.join(root, file)], { encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, 'Syntax check failed: ' + file);
}
const pages = { '/': 'public/index.html', '/docs': 'public/docs.html', '/playground': 'public/playground.html' };
const ids = new Map();
for (const [route, file] of Object.entries(pages)) {
  const html = read(file), values = [...html.matchAll(/\bid="([^"]+)"/g)].map((value) => value[1]);
  assert.equal(new Set(values).size, values.length, 'Duplicate IDs: ' + file); ids.set(route, new Set(values));
  assert.match(html, /<html lang="en">/); assert.match(html, /<main id="main"/);
  assert.ok(!/\son[a-z]+\s*=|<script(?![^>]*\bsrc=)|javascript:/i.test(html), 'Inline execution is forbidden: ' + file);
  assert.ok(!html.includes('—'), 'Use normal hyphens: ' + file);
  for (const match of html.matchAll(/(?:src|href)="(\/[^"#?]+)(?:[?#][^"]*)?"/g)) {
    const target = match[1];
    if (!Object.hasOwn(pages, target)) assert.ok(fs.existsSync(path.join(root, 'public', target)), 'Missing local asset: ' + target);
  }
}
for (const [route, file] of Object.entries(pages)) for (const match of read(file).matchAll(/href="([^"#]*)#([^"]+)"/g)) {
  const target = match[1] || route;
  if (ids.has(target)) assert.ok(ids.get(target).has(match[2]), 'Broken documentation anchor: ' + match[0]);
}
const spec = JSON.parse(read('public/openapi.json'));
assert.equal(spec.openapi, '3.1.0');
for (const route of ['/v1/challenges', '/v1/verifications', '/v1/proofs/consume']) assert.ok(spec.paths[route]?.post);
for (const file of ['src/core/service.js','src/sdk/client.js','bin/robustotp.js','prisma/migrations/20261207000000_verification_v3/migration.sql','README.md','SECURITY.md','docs/INTEGRATION.md','examples/nextjs/README.md']) assert.ok(read(file).length > 100);
assert.ok(!/rm -rf|Remove-Item|Set-ExecutionPolicy|Invoke-WebRequest|curl.*\|/i.test(read('install.sh') + read('install.ps1')), 'Installers must preserve existing files');
assert.ok(fs.statSync(path.join(root, 'public/fonts/public-sans-latin.woff2')).size < 100000);
assert.ok(fs.existsSync(path.join(root, 'public/fonts/OFL.txt')));
console.info('Release checks passed: source syntax, static routes/assets, docs links, API contract, font and safe installers.');
