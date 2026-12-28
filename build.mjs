// Bundles everything (code, styles, fonts) into one HTML file that runs from
// file:// with no server and no network.
import { build } from 'esbuild';
import { readFile, writeFile, mkdir } from 'node:fs/promises';

const font = async (family, pkg, weight) => {
  const data = await readFile(`node_modules/@fontsource/${pkg}/files/${pkg}-latin-${weight}-normal.woff2`);
  return `@font-face{font-family:"${family}";font-weight:${weight};src:url(data:font/woff2;base64,${data.toString('base64')}) format("woff2")}`;
};

const cssText = await readFile('src/style.css', 'utf8');
const js = await build({ entryPoints: ['src/main.js'], bundle: true, minify: true, format: 'iife', target: 'es2022', write: false, legalComments: 'inline' });
const fonts = (await Promise.all([['B612', 'b612', 400], ['B612', 'b612', 700], ['B612 Mono', 'b612-mono', 400], ['B612 Mono', 'b612-mono', 700]].map((f) => font(...f)))).join('');
const html = (await readFile('src/index.html', 'utf8'))
  .replace('/*FONTS*/', () => fonts)
  .replace('/*CSS*/', () => '\n' + cssText)
  .replace('/*JS*/', () => js.outputFiles[0].text.replace(/<\/script/gi, '<\\/script'));

await mkdir('dist', { recursive: true });
await writeFile('dist/aerial-ace.html', html);
console.log(`dist/aerial-ace.html  ${(html.length / 1024).toFixed(0)} KB`);
