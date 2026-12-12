import { readFileSync, existsSync, statSync, writeFileSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const errors = [];
const warnings = [];
const ok = (msg) => console.log(`OK  ${msg}`);
const fail = (msg) => { errors.push(msg); console.log(`NG  ${msg}`); };
const warn = (msg) => { warnings.push(msg); console.log(`WARN ${msg}`); };

function pngSize(path) {
  const b = readFileSync(path);
  const sig = [137,80,78,71,13,10,26,10];
  if (b.length < 24 || sig.some((v,i)=>b[i]!==v)) return null;
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

// manifest.json
let manifest;
try {
  manifest = JSON.parse(readFileSync('manifest.json','utf8'));
  ok('manifest.json is valid JSON');
} catch (e) { fail(`manifest.json: ${e.message}`); }
if (manifest) {
  for (const k of ['name','short_name','start_url','display','icons']) {
    if (!manifest[k]) fail(`manifest.json missing ${k}`);
  }
  for (const icon of manifest.icons ?? []) {
    if (!existsSync(icon.src)) { fail(`manifest icon missing: ${icon.src}`); continue; }
    const size = pngSize(icon.src);
    if (!size) { fail(`${icon.src} is not a PNG`); continue; }
    if (icon.sizes && icon.sizes !== `${size[0]}x${size[1]}`) {
      fail(`${icon.src} sizes=${icon.sizes} but actual ${size[0]}x${size[1]}`);
    } else ok(`${icon.src} ${size[0]}x${size[1]}`);
    const kb = Math.round(statSync(icon.src).size/1024);
    if (kb > 500) warn(`${icon.src} is ${kb}KB`);
  }
}

// HTML files: local references + inline script syntax
const tmp = mkdtempSync(join(tmpdir(),'bread-check-'));
for (const file of ['index.html','dashboard.html']) {
  const html = readFileSync(file,'utf8');
  const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(m=>m[1]);
  for (const ref of refs) {
    if (!ref || ref.startsWith('http') || ref.startsWith('#') || ref.startsWith('data:') || ref.includes('${')) continue;
    const path = ref.split(/[?#]/)[0].replace(/^\.\//,'');
    if (path && !existsSync(path)) fail(`${file} references missing file: ${ref}`);
  }
  ok(`${file} local references checked (${refs.length})`);

  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
  scripts.forEach((code,i)=>{
    const p = join(tmp, `${file}.${i}.js`);
    writeFileSync(p, code);
    try { execFileSync(process.execPath, ['--check', p], {stdio:'pipe'}); ok(`${file} inline script #${i+1} syntax`); }
    catch (e) { fail(`${file} inline script #${i+1}: ${e.stderr?.toString().split('\n')[0] ?? e.message}`); }
  });

  if (!/const GAS_URL = 'https:\/\//.test(html)) fail(`${file} GAS_URL missing or not https`);
  else ok(`${file} GAS_URL present (https)`);
}

// service worker
try { execFileSync(process.execPath, ['--check','sw.js'], {stdio:'pipe'}); ok('sw.js syntax'); }
catch (e) { fail(`sw.js: ${e.message}`); }
const sw = readFileSync('sw.js','utf8');
const shell = sw.match(/const SHELL = \[([^\]]+)\]/)?.[1] ?? '';
for (const m of shell.matchAll(/'([^']+)'/g)) {
  const path = m[1].replace(/^\.\//,'') || 'index.html';
  if (!existsSync(path)) fail(`sw.js SHELL missing file: ${m[1]}`);
}
ok('sw.js SHELL files checked');

console.log(`\n${errors.length} error(s), ${warnings.length} warning(s)`);
if (errors.length) process.exit(1);
