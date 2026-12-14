// Build the 3D layer and inline it into index.html (the page stays a single file that also works offline).
//   npm install && npm run build
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';

const out = await build({ entryPoints: ['src/lab3d.js'], bundle: true, format: 'iife', globalName: 'Q3', minify: true, target: 'es2020', write: false, legalComments: 'none' });
const js = out.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const page = readFileSync('index.html', 'utf8');
const tag = '<script id="q3lib">';
const block = `${tag}/* three.js (MIT) + src/lab3d.js, built by tools/build.mjs */\n${js}</script>\n`;
let html;
if (page.includes(tag)) {
  const a = page.indexOf(tag), b = page.indexOf('</script>\n', a) + '</script>\n'.length;
  html = page.slice(0, a) + block + page.slice(b);
} else {
  const anchor = '<script>\n"use strict";';
  if (!page.includes(anchor)) throw new Error('main script anchor not found');
  html = page.replace(anchor, block + anchor);
}
writeFileSync('index.html', html);
console.log(`index.html: 3D bundle ${(js.length / 1024).toFixed(0)} KB, page ${(html.length / 1024).toFixed(0)} KB`);
