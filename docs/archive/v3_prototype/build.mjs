import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const { rolldown } = await import(pathToFileURL('C:/Users/Steve/one_skill_wonder/node_modules/rolldown/dist/index.mjs').href);
const b = await rolldown({ input: 'src/main.js' });
await b.write({ file: 'out.js', format: 'iife', minify: true });
const js = readFileSync('out.js', 'utf8').replace(/<\/script/g, '<\\/script');
const shell = readFileSync('shell.html', 'utf8').replace('<main>', () => '</head>\n<body>\n<main>');
writeFileSync('index.html', `<!DOCTYPE html>\n<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">\n${shell}<script>${js}</script></body></html>`);
console.log('ok', js.length);
