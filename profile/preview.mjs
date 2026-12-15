// Página local com o README nos dois temas, na largura que o GitHub usa.
import { readFile, writeFile } from 'node:fs/promises';

const dir = new URL('./', import.meta.url);
const readme = await readFile(new URL('../README.md', dir), 'utf8');

async function column(theme) {
  let html = readme.replace(/<picture><source[^>]*><img src="([^"]+)-light\.svg"/g, `<picture><img src="$1-${theme}.svg"`);
  for (const [, path] of html.matchAll(/src="(profile\/cards\/[^"]+)"/g)) {
    const svg = await readFile(new URL(`../${path}`, dir));
    html = html.replace(`src="${path}"`, `src="data:image/svg+xml;base64,${svg.toString('base64')}"`);
  }
  return `<section class="${theme}"><div>${html}</div></section>`;
}

const page = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Prévia do perfil</title>
<style>body{margin:0;font-family:sans-serif}section{padding:24px 16px}section>div{max-width:846px;margin:auto}
.dark{background:#0d1117}.light{background:#fff}p{margin:0 0 16px}img{max-width:100%}</style>
${await column('dark')}${await column('light')}</html>`;
await writeFile(new URL('preview.html', dir), page);
console.log('Open profile/preview.html in your browser.');
