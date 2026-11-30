// Сборка одного самодостаточного HTML-файла: department-3d.html
// Запуск: npm install && npm run build   (открывается двойным кликом, без сервера)
import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';

const result = await build({
  entryPoints: ['src/main.js'],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2020'],
  legalComments: 'none',
  write: false,
});
const js = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const template = await readFile('src/template.html', 'utf8');
const html = template.replace('/*__APP_JS__*/', () => js);
await writeFile('department-3d.html', html);
console.log(`department-3d.html: ${(html.length / 1024).toFixed(0)} KB`);
