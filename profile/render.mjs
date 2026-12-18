// Desenha cada card duas vezes (claro e escuro) e escreve o README.md.
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import * as icons from 'simple-icons';
import subsetFont from 'subset-font';

const dir = new URL('./', import.meta.url);
const root = new URL('../', dir);
const config = JSON.parse(await readFile(new URL('config.json', dir), 'utf8'));

const THEMES = {
  light: {
    card: '#F2FAF3', border: '#CFE5D4', text: '#0A1F10', muted: '#557060',
    squares: ['#E0EDE3', '#B4E1C0', '#6CC785', '#1F9D45', '#0B5F28'],
    accent: '#15803D',
    // sombra da foto, do mais escuro ao mais claro
    photo: ['#03230F', '#0A4A1F', '#12702F', '#2E9E50', '#74C78A', '#A6DDB4', '#C4EBCE'],
  },
  dark: {
    card: '#0A140D', border: '#1A2E20', text: '#F0FBF2', muted: '#8BA893',
    squares: ['#13241A', '#0E4429', '#1B7A3A', '#2DB84D', '#6BE585'],
    accent: '#56D974',
    photo: ['#040B06', '#0D4220', '#14602E', '#1E8A41', '#35B95A', '#74E08E', '#BDF5C9'],
  },
};

const LOOP = 12; // segundos
const CLEAR = 93; // % em que todo mundo some junto

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const n = (v) => Number(v.toFixed(2));

// Aleatório com semente: o mesmo card sai sempre igual, e o workflow só faz commit se algo mudou.
function random(seed) {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- dados ----------

function sampleData() {
  const rnd = random(7);
  const end = new Date('2026-12-15T00:00:00Z');
  const days = Array.from({ length: 367 }, (_, i) => {
    const date = new Date(end);
    date.setUTCDate(end.getUTCDate() - 366 + i);
    const busy = i > 250 && i < 274;
    const level = busy ? 1 + Math.floor(rnd() * 4) : rnd() < 0.42 ? 0 : Math.floor(rnd() * 5);
    return { date: date.toISOString().slice(0, 10), count: level * 2, level };
  });
  return {
    sample: true,
    stats: { commits: 640, prs: 48, issues: 12, stars: 9, repos: 10 },
    languages: { TypeScript: 46, JavaScript: 33, CSS: 11, HTML: 6, 'C#': 4 },
    total: days.reduce((sum, day) => sum + day.count, 0),
    days,
  };
}

async function loadData() {
  try {
    return JSON.parse(await readFile(new URL('data/github.json', dir), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return sampleData();
  }
}

// ---------- fonte ----------

const fontFile = (weight) =>
  readFile(new URL(`node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-${weight}-normal.woff2`, root));
const fonts = { 400: await fontFile(400), 700: await fontFile(700) };

async function fontFaces(used) {
  let css = '';
  for (const weight of [400, 700]) {
    const letters = [...used[weight]].sort().join('');
    if (!letters) continue;
    const font = await subsetFont(fonts[weight], letters, { targetFormat: 'woff2' });
    css += `@font-face{font-family:J;font-weight:${weight};src:url(data:font/woff2;base64,${font.toString('base64')}) format("woff2")}`;
  }
  return css;
}

// ---------- card ----------

class Card {
  constructor(width, height, theme, label) {
    Object.assign(this, { width, height, t: theme, label, body: [], defs: '' });
    this.frames = new Map();
    this.used = { 400: new Set(), 700: new Set() };
  }

  add(...parts) {
    this.body.push(...parts);
  }

  // Classe que mostra o elemento no segundo `at` e o esconde no fim do ciclo.
  // O estado sem animação é sempre o card pronto.
  show(kind, at, length = 0.35) {
    const from = n((Math.round(at * 20) / 20 / LOOP) * 100);
    const to = n(from + (length / LOOP) * 100);
    const key = `${kind}${String(from).replace('.', '_')}`;
    if (!this.frames.has(key)) {
      const [hidden, shown] = {
        f: ['opacity:0', 'opacity:1'],
        p: ['opacity:0;transform:scale(.2)', 'opacity:1;transform:none'],
        d: ['opacity:0;transform:translateY(-26px)', 'opacity:1;transform:none'],
        x: ['opacity:0;transform:scaleX(0)', 'opacity:1;transform:none'],
        y: ['transform:scaleY(0)', 'transform:none'],
      }[kind];
      const end = kind === 'y' ? `${CLEAR}%{${shown};opacity:1}97%,100%{${hidden};opacity:0}` : `${CLEAR}%{${shown}}97%,100%{${hidden}}`;
      const origin = kind === 'y' ? ';transform-origin:top' : '';
      this.frames.set(
        key,
        `@keyframes ${key}{0%,${from}%{${hidden}}${to}%{${shown}}${end}}.${key}{animation:${key} ${LOOP}s infinite${origin}}`,
      );
    }
    return key;
  }

  square(x, y, size, fill, cls = '', radius = size * 0.2) {
    return `<rect${cls && ` class="${cls}"`} x="${n(x)}" y="${n(y)}" width="${n(size)}" height="${n(size)}" rx="${n(radius)}" fill="${fill}"/>`;
  }

  text(x, y, value, { size = 22, weight = 400, fill = this.t.text, anchor = '', cls = '' } = {}) {
    for (const letter of String(value)) this.used[weight].add(letter);
    return `<text${cls && ` class="${cls}"`} x="${n(x)}" y="${n(y)}" font-size="${size}" font-weight="${weight}" fill="${fill}"${anchor && ` text-anchor="${anchor}"`}>${esc(value)}</text>`;
  }

  title(name, command, sample) {
    this.add(this.square(36, 34, 16, this.t.squares[3]));
    this.add(this.text(64, 49, name, { weight: 700 }));
    if (command) this.add(this.text(64 + (name.length + 1.5) * 13.2, 49, command, { size: 20, fill: this.t.muted }));
    if (sample) this.add(this.text(this.width - 36, 49, 'Sample data', { size: 18, fill: this.t.accent, anchor: 'end' }));
  }

  async svg() {
    const { width, height, t } = this;
    const css =
      (await fontFaces(this.used)) +
      'text{font-family:J,ui-monospace,monospace;white-space:pre}[class]{transform-box:fill-box;transform-origin:center}' +
      [...this.frames.values()].join('') +
      '@media(prefers-reduced-motion:reduce){*{animation:none!important}}';
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(this.label)}">` +
      `<style>${css}</style>${this.defs && `<defs>${this.defs}</defs>`}` +
      `<rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="14" fill="${t.card}" stroke="${t.border}" stroke-width="2"/>` +
      `${this.body.join('')}</svg>\n`
    );
  }
}

// ---------- header ----------

const LETTERS = {
  A: '01110 10001 10001 11111 10001 10001 10001', B: '11110 10001 10001 11110 10001 10001 11110',
  C: '01110 10001 10000 10000 10000 10001 01110', D: '11110 10001 10001 10001 10001 10001 11110',
  E: '11111 10000 10000 11110 10000 10000 11111', F: '11111 10000 10000 11110 10000 10000 10000',
  G: '01110 10001 10000 10111 10001 10001 01110', H: '10001 10001 10001 11111 10001 10001 10001',
  I: '11111 00100 00100 00100 00100 00100 11111', J: '00111 00010 00010 00010 00010 10010 01100',
  K: '10001 10010 10100 11000 10100 10010 10001', L: '10000 10000 10000 10000 10000 10000 11111',
  M: '10001 11011 10101 10101 10001 10001 10001', N: '10001 11001 10101 10011 10001 10001 10001',
  O: '01110 10001 10001 10001 10001 10001 01110', P: '11110 10001 10001 11110 10000 10000 10000',
  Q: '01110 10001 10001 10001 10101 10010 01101', R: '11110 10001 10001 11110 10100 10010 10001',
  S: '01111 10000 10000 01110 00001 00001 11110', T: '11111 00100 00100 00100 00100 00100 00100',
  U: '10001 10001 10001 10001 10001 10001 01110', V: '10001 10001 10001 10001 10001 01010 00100',
  W: '10001 10001 10001 10101 10101 11011 10001', X: '10001 10001 01010 00100 01010 10001 10001',
  Y: '10001 10001 01010 00100 00100 00100 00100', Z: '11111 00001 00010 00100 01000 10000 11111',
};

const CELLS = 40;

// Foto em 40x40: para cada quadrado, o nível de luz (0 a 6), ou -1 no fundo transparente.
async function readPhoto() {
  const { data } = await sharp(await readFile(new URL(config.photo, dir)))
    .ensureAlpha()
    .resize(CELLS, CELLS, { fit: 'cover', kernel: 'linear' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const light = [];
  for (let i = 0; i < CELLS * CELLS; i++) {
    const [r, g, b, a] = data.subarray(i * 4, i * 4 + 4);
    light.push(a < 128 ? null : 0.3 * r + 0.59 * g + 0.11 * b);
  }
  const sorted = light.filter((v) => v !== null).sort((a, b) => a - b);
  const low = sorted[Math.floor(sorted.length * 0.03)];
  const high = sorted[Math.floor(sorted.length * 0.995)];
  return light.map((v) => {
    if (v === null) return -1;
    const k = Math.min(1, Math.max(0, (v - low) / (high - low)));
    return Math.min(6, Math.floor(k * 7));
  });
}
const photo = await readPhoto();

function header(t) {
  const card = new Card(1280, 420, t, `${config.name}. ${config.role}. ${config.location}.`);
  const rnd = random(11);

  // Foto: mesmo efeito do nome. São mais de mil quadrados, então em vez de animar um por um,
  // cada um entra num de 160 grupos, e o grupo inteiro viaja junto. Os quadrados de um grupo
  // ficam espalhados pela foto, então o olho vê cada um indo para um lado.
  const pitch = 8.5;
  const trips = Array.from({ length: 160 }, () => ({
    dx: Math.round((rnd() - 0.5) * 60),
    dy: Math.round((rnd() - 0.5) * 60),
    squares: '',
  })).filter((trip) => trip.dx || trip.dy);
  const taken = new Set();
  const inside = (v) => v >= 0 && v < CELLS;
  photo.forEach((level, i) => {
    if (level < 0) return;
    const col = i % CELLS;
    const row = Math.floor(i / CELLS);
    // Procura uma viagem que comece dentro da grade e, se der, numa casa livre.
    let trip = null;
    for (let tries = 0; tries < 200; tries++) {
      const option = trips[Math.floor(rnd() * trips.length)];
      const start = [col + option.dx, row + option.dy];
      if (!start.every(inside)) continue;
      trip = option;
      if (!taken.has(String(start))) break;
    }
    if (!trip) throw new Error('No start position for a photo square.');
    taken.add(String([col + trip.dx, row + trip.dy]));
    trip.squares += card.square(40 + col * pitch, 40 + row * pitch, 7.3, t.photo[level], '', 1.6);
  });
  card.defs +=
    `<pattern id="empty" x="40" y="40" width="${pitch}" height="${pitch}" patternUnits="userSpaceOnUse">` +
    `<rect width="7.3" height="7.3" rx="1.6" fill="${t.squares[0]}"/></pattern>`;
  card.add(`<rect x="40" y="40" width="${CELLS * pitch}" height="${CELLS * pitch}" fill="url(#empty)"/>`);
  card.frames.set(
    'bits',
    `@keyframes bits{0%,7%{transform:translate(var(--x),var(--y));opacity:.45}19%{transform:translate(0,var(--y));opacity:.45}30%,86%{transform:translate(0,0);opacity:1}92%{transform:translate(0,var(--y));opacity:.45}99%,100%{transform:translate(var(--x),var(--y));opacity:.45}}.bits{animation:bits ${LOOP}s infinite backwards ease-in-out}`,
  );
  for (const { dx, dy, squares } of trips) {
    if (squares) card.add(`<g class="bits" style="--x:${n(dx * pitch)}px;--y:${n(dy * pitch)}px;animation-delay:${n(rnd() * 0.9)}s">${squares}</g>`);
  }

  const name = config.name.toUpperCase();
  for (const letter of name) {
    if (!LETTERS[letter]) throw new Error(`No pixel letter for "${letter}". Use A to Z in config.name.`);
  }
  const cols = name.length * 6 + 3;
  const cell = Math.min(810 / cols, 270 / 11);
  const left = 430;
  const top = 40;
  const size = cell * 0.84;
  const lit = new Set();
  [...name].forEach((letter, k) =>
    LETTERS[letter].split(' ').forEach((line, row) =>
      [...line].forEach((bit, col) => bit === '1' && lit.add(`${2 + k * 6 + col},${2 + row}`)),
    ),
  );

  let grid = '';
  let clip = '';
  const targets = [];
  for (let col = 0; col < cols; col++) {
    for (let row = 0; row < 11; row++) {
      const x = left + col * cell;
      const y = top + row * cell;
      grid += card.square(x, y, size, t.squares[0]);
      if (lit.has(`${col},${row}`)) {
        clip += card.square(x, y, size, '#fff');
        targets.push({ col, row, x, y });
      }
    }
  }
  // Cada quadrado do nome começa numa casa sorteada, em tom escuro, e viaja até o
  // seu lugar: primeiro na horizontal, depois na vertical. Sem animação, já está no lugar.
  const starts = Array.from({ length: cols * 11 }, (_, i) => ({ col: i % cols, row: Math.floor(i / cols) }));
  for (let i = starts.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [starts[i], starts[j]] = [starts[j], starts[i]];
  }
  const letters = targets.map(({ col, row, x, y }, i) => {
    const dx = n((starts[i].col - col) * cell);
    const dy = n((starts[i].row - row) * cell);
    const shade = t.squares[1 + Math.floor(rnd() * 2)];
    const delay = n(col * 0.035 + rnd() * 0.4);
    return card
      .square(x, y, size, t.squares[3], 'dot')
      .replace('<rect', `<rect style="--x:${dx}px;--y:${dy}px;--c:${shade};animation-delay:${delay}s"`);
  });

  const away = 'transform:translate(var(--x),var(--y));fill:var(--c)';
  const turn = 'transform:translate(0,var(--y));fill:var(--c)';
  const home = `transform:translate(0,0);fill:${t.squares[3]}`;
  card.frames.set(
    'dots',
    `@keyframes dots{0%,7%{${away}}19%{${turn}}30%,86%{${home}}92%{${turn}}99%,100%{${away}}}.dot{animation:dots ${LOOP}s infinite backwards ease-in-out}` +
      `.sweep{opacity:0}@keyframes sweep{0%,46%{opacity:1;transform:translateX(0)}62%{opacity:1;transform:translateX(1100px)}63%,100%{opacity:0;transform:translateX(1100px)}}.sweep{animation:sweep ${LOOP}s infinite ease-in-out}`,
  );
  card.defs +=
    `<clipPath id="name">${clip}</clipPath>` +
    '<linearGradient id="glow"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>';
  card.add(`<g>${grid}</g>`, ...letters);
  card.add(`<g clip-path="url(#name)"><rect class="sweep" x="${left - 220}" y="${top}" width="200" height="280" fill="url(#glow)"/></g>`);

  card.add(card.text(left, 350, config.role, { size: 26, weight: 700, cls: card.show('f', 4.6) }));
  const place = `${config.location}${config.tagline ? `  |  ${config.tagline}` : ''}`;
  card.add(`<g class="${card.show('f', 5)}">${card.square(left, 366, 13, t.squares[3])}${card.text(left + 24, 380, place, { size: 20, fill: t.muted })}</g>`);
  return card;
}

// ---------- about ----------

function about(t) {
  const step = 48;
  const { about: lines } = config;
  const height = 92 + lines.length * step + 14;
  const card = new Card(1280, height, t, `About: ${lines.map((l) => `${l.message} (${l.date})`).join('; ')}`);
  card.title('about', 'git log --graph');
  const y = (i) => 112 + i * step;

  lines.slice(1).forEach((_, i) => {
    card.add(`<rect class="${card.show('y', 0.7 + i * 0.55, 0.45)}" x="49" y="${y(i)}" width="4" height="${step}" fill="${t.squares[2]}"/>`);
  });
  lines.forEach((line, i) => {
    const hash = createHash('sha1').update(line.message).digest('hex').slice(0, 7);
    const head = i === 0 ? '(HEAD -> main) ' : '';
    const start = 84 + 9 * 13.2;
    card.add(card.square(42, y(i) - 9, 18, i === 0 ? t.squares[4] : t.squares[3], card.show('p', 0.4 + i * 0.55)));
    card.add(
      `<g class="${card.show('f', 0.6 + i * 0.55)}">` +
        card.text(84, y(i) + 7, hash, { fill: t.muted }) +
        (head && card.text(start, y(i) + 7, head, { weight: 700, fill: t.accent })) +
        card.text(start + head.length * 13.2, y(i) + 7, line.message) +
        card.text(1240, y(i) + 7, line.date, { size: 20, fill: t.muted, anchor: 'end' }) +
        '</g>',
    );
  });
  return card;
}

// ---------- logos ----------

const LOGOS = {
  JavaScript: 'siJavascript', TypeScript: 'siTypescript', React: 'siReact', 'Next.js': 'siNextdotjs',
  'Vue.js': 'siVuedotjs', 'Node.js': 'siNodedotjs', Express: 'siExpress', GSAP: 'siGsap', Jest: 'siJest',
  Zod: 'siZod', Vercel: 'siVercel', Analytics: 'siGoogleanalytics', Git: 'siGit', github: 'siGithub',
};
// Desenhos próprios, em linha, para o que o simple-icons não tem (grade de 24x24).
const LINES = {
  'React Native': '<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M10.5 18.8h3"/><ellipse cx="12" cy="10" rx="4" ry="1.6"/><ellipse cx="12" cy="10" rx="4" ry="1.6" transform="rotate(60 12 10)"/><ellipse cx="12" cy="10" rx="4" ry="1.6" transform="rotate(120 12 10)"/>',
  Playwright: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M2 8.5h20M10 11.5v5l4.5-2.5z"/>',
  AWS: '<path d="M7 18.5a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 8.9a4.8 4.8 0 0 1-.5 9.6z"/>',
  linkedin: '<rect x="2.5" y="2.5" width="19" height="19" rx="2.5"/><path d="M7.2 10.5v6.8M7.2 6.8v.2M11.2 17.3v-6.8M11.2 13.6c0-4 5.6-4.2 5.6-.2v3.9"/>',
  site: '<circle cx="12" cy="12" r="9.5"/><path d="M2.5 12h19M12 2.5c5.5 5.2 5.5 13.8 0 19M12 2.5c-5.5 5.2-5.5 13.8 0 19"/>',
  other: '<path d="M8 6l-6 6 6 6M16 6l6 6-6 6"/>',
};

function logo(name, x, y, size, color) {
  const icon = icons[LOGOS[name]];
  const place = `transform="translate(${n(x)} ${n(y)}) scale(${n(size / 24)})"`;
  if (icon) return `<g ${place}><path d="${icon.path}" fill="${color}"/></g>`;
  return `<g ${place} fill="none" stroke="${color}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${LINES[name] ?? LINES.other}</g>`;
}

// ---------- stack ----------

function stack(t) {
  const { stack: tools } = config;
  const rows = Math.ceil(tools.length / 8);
  const card = new Card(1280, 78 + rows * 136 + 22, t, `Stack: ${tools.join(', ')}`);
  card.title('stack', `ls ~/stack | wc -l  ${tools.length}`);
  tools.forEach((tool, i) => {
    const x = 36 + (i % 8) * 152.6;
    const y = 78 + Math.floor(i / 8) * 136;
    card.add(
      `<g class="${card.show('x', 0.4 + i * 0.14, 0.4)}">` +
        `<rect x="${n(x)}" y="${y}" width="140" height="122" rx="12" fill="${t.squares[0]}"/>` +
        logo(tool, x + 47, y + 20, 46, t.accent) +
        card.text(x + 70, y + 100, tool, { size: 18, anchor: 'middle' }) +
        '</g>',
    );
  });
  return card;
}

// ---------- stats e linguagens ----------

const short = (v) => (v >= 10000 ? `${(v / 1000).toFixed(0)}k` : v >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(v));

function stats(t, data) {
  const labels = { commits: 'commits', prs: 'PRs', issues: 'issues', stars: 'stars', repos: 'repos' };
  const entries = Object.entries(labels).map(([key, label]) => [label, data.stats[key]]);
  const card = new Card(630, 380, t, `Stats: ${entries.map(([l, v]) => `${v} ${l}`).join(', ')}`);
  card.title('stats', '', data.sample);
  const max = Math.log10(Math.max(...entries.map(([, v]) => v), 10) + 1);
  entries.forEach(([label, value], i) => {
    const center = 85 + i * 115;
    const blocks = value === 0 ? 0 : Math.max(1, Math.round((Math.log10(value + 1) / max) * 9));
    for (let b = 0; b < 9; b++) {
      const y = 310 - b * 22;
      card.add(`<rect x="${center - 34}" y="${y}" width="68" height="18" rx="4" fill="${t.squares[0]}"/>`);
      if (b < blocks) {
        const shade = t.squares[Math.min(4, 2 + Math.floor((b / 9) * 3))];
        card.add(`<rect class="${card.show('d', 0.4 + i * 0.3 + b * 0.13)}" x="${center - 34}" y="${y}" width="68" height="18" rx="4" fill="${shade}"/>`);
      }
    }
    card.add(card.text(center, 118, short(value), { size: 24, weight: 700, anchor: 'middle', cls: card.show('f', 0.6 + i * 0.3 + blocks * 0.13) }));
    card.add(card.text(center, 356, label, { size: 18, fill: t.muted, anchor: 'middle' }));
  });
  return card;
}

// Arredonda para somar exatamente 100.
function percentages(languages) {
  const sorted = Object.entries(languages).sort((a, b) => b[1] - a[1]);
  const top = sorted.length > 5 ? [...sorted.slice(0, 4), ['Other', sorted.slice(4).reduce((s, [, v]) => s + v, 0)]] : sorted;
  const total = top.reduce((sum, [, v]) => sum + v, 0);
  if (!total) return [];
  const parts = top.map(([name, v]) => ({ name, exact: (v / total) * 100 }));
  parts.forEach((p) => (p.value = Math.floor(p.exact)));
  const missing = 100 - parts.reduce((sum, p) => sum + p.value, 0);
  [...parts].sort((a, b) => b.exact - b.value - (a.exact - a.value)).slice(0, missing).forEach((p) => p.value++);
  return parts;
}

function languages(t, data) {
  const parts = percentages(data.languages);
  const card = new Card(630, 380, t, `Languages: ${parts.map((p) => `${p.name} ${p.value}%`).join(', ')}`);
  card.title('languages', '', data.sample);
  const colors = [t.squares[3], t.squares[4], t.squares[2], t.squares[1], t.muted];
  const order = parts.flatMap((p, i) => Array(p.value).fill(i));
  for (let i = 0; i < 100; i++) {
    const x = 36 + (i % 10) * 27;
    const y = 82 + Math.floor(i / 10) * 27;
    card.add(card.square(x, y, 23, t.squares[0]));
    if (order[i] !== undefined) card.add(card.square(x, y, 23, colors[order[i]], card.show('p', 0.4 + i * 0.045)));
  }
  parts.forEach((p, i) => {
    const y = 110 + i * 52;
    card.add(
      `<g class="${card.show('f', 0.6 + order.indexOf(i) * 0.045)}">` +
        card.square(340, y - 14, 18, colors[i]) +
        card.text(370, y + 2, p.name, { size: 20 }) +
        card.text(594, y + 2, p.value === 0 ? '<1%' : `${p.value}%`, { size: 20, weight: 700, anchor: 'end' }) +
        '</g>',
    );
  });
  return card;
}

// ---------- streak ----------

function streaks(days) {
  let longest = { length: 0, start: 0 };
  let run = 0;
  days.forEach((day, i) => {
    run = day.count > 0 ? run + 1 : 0;
    if (run > longest.length) longest = { length: run, start: i - run + 1 };
  });
  // Hoje ainda pode estar em branco sem quebrar a sequência atual.
  let last = days.length - 1;
  if (last >= 0 && days[last].count === 0) last--;
  let current = 0;
  while (last - current >= 0 && days[last - current].count > 0) current++;
  return { longest, current: { length: current, start: last - current + 1 } };
}

function streak(t, data) {
  const { days } = data;
  const { longest, current } = streaks(days);
  const day = (i) => new Date(`${days[i].date}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const range = ({ length, start }) => (length ? (length === 1 ? day(start) : `${day(start)} - ${day(start + length - 1)}`) : 'no streak yet');
  const plural = (v) => `${v} ${v === 1 ? 'day' : 'days'}`;
  const card = new Card(1280, 300, t, `${data.total} contributions in the last year. Current streak: ${plural(current.length)}. Longest streak: ${plural(longest.length)}.`);
  card.title('streak', 'last 12 months', data.sample);

  const offset = new Date(`${days[0].date}T00:00:00Z`).getUTCDay();
  const weeks = new Map();
  const lit = [];
  let month = -1;
  days.forEach((d, i) => {
    const col = Math.floor((i + offset) / 7);
    const row = (i + offset) % 7;
    const x = 36 + col * 17.2;
    const y = 112 + row * 22;
    weeks.set(col, (weeks.get(col) ?? '') + card.square(x, y, 14.5, t.squares[d.level]));
    const k = i - longest.start;
    if (k >= 0 && k < longest.length) {
      const at = 3 + (k / Math.max(longest.length, 12)) * 4;
      lit.push(`<rect class="${card.show('p', at)}" x="${n(x - 1)}" y="${n(y - 1)}" width="16.5" height="16.5" rx="4" fill="${t.squares[4]}" stroke="${t.text}" stroke-width="1.6"/>`);
    }
    const date = new Date(`${d.date}T00:00:00Z`);
    if (date.getUTCMonth() !== month) {
      month = date.getUTCMonth();
      // Um mês que começa no meio (o primeiro do gráfico) fica sem nome.
      if (date.getUTCDate() === 1 && col < 51) {
        card.add(card.text(x, 98, date.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }), { size: 16, fill: t.muted }));
      }
    }
  });
  for (const [col, squares] of weeks) card.add(`<g class="${card.show('f', 0.3 + col * 0.045)}">${squares}</g>`);
  card.add(...lit);

  [
    [short(data.total), 'contributions', 'in the last year'],
    [plural(current.length), 'current streak', range(current)],
    [plural(longest.length), 'longest streak', range(longest)],
  ].forEach(([value, label, note], i) => {
    const y = 106 + i * 66;
    card.add(
      `<g class="${card.show('f', 1.5 + i * 0.6)}">` +
        card.text(990, y, value, { size: 24, weight: 700, fill: i === 2 ? t.accent : t.text }) +
        card.text(990, y + 25, label, { size: 17 }) +
        card.text(1244, y, note, { size: 15, fill: t.muted, anchor: 'end' }) +
        '</g>',
    );
  });
  return card;
}

// ---------- projetos, links e rodapé ----------

function projectsTitle(t) {
  const card = new Card(1280, 84, t, 'Projects');
  card.title('projects', 'ls ~/projects');
  return card;
}

function wrap(text, width) {
  const lines = [''];
  for (const word of text.split(' ')) {
    if ((lines.at(-1) + ' ' + word).trim().length > width) lines.push(word);
    else lines[lines.length - 1] = (lines.at(-1) + ' ' + word).trim();
  }
  return lines.slice(0, 3);
}

const project = (item) => (t) => {
  const card = new Card(630, 240, t, `${item.name}: ${item.description}`);
  card.add(card.square(36, 36, 18, t.squares[3], card.show('p', 0.3)));
  card.add(card.text(68, 53, item.name, { size: 24, weight: 700, cls: card.show('f', 0.5) }));
  wrap(item.description, 45).forEach((line, i) => card.add(card.text(36, 98 + i * 28, line, { size: 20, fill: t.muted, cls: card.show('f', 0.8 + i * 0.2) })));
  const tags = [item.language, ...(item.tags ?? [])].filter(Boolean).join('  /  ');
  card.add(`<g class="${card.show('f', 1.5)}">${card.square(36, 196, 14, t.squares[4])}${card.text(60, 209, tags, { size: 18 })}</g>`);
  return card;
};

const link = (item) => (t) => {
  const card = new Card(290, 84, t, item.label);
  const size = Math.min(20, 205 / (item.label.length * 0.6));
  const width = 30 + 12 + item.label.length * size * 0.6;
  const x = (290 - width) / 2;
  card.add(`<g class="${card.show('f', 0.4)}">${logo(item.icon, x, 27, 30, t.accent)}${card.text(x + 42, 49, item.label, { size: n(size), weight: 700 })}</g>`);
  return card;
};

function footer(t) {
  const card = new Card(1280, 150, t, 'git push origin main. Everything up-to-date.');
  card.add(card.text(36, 52, '$', { fill: t.accent, weight: 700 }), card.text(62, 52, 'git push origin main', { cls: card.show('f', 0.3) }));
  const total = 70;
  for (let i = 0; i < total; i++) {
    const x = 36 + i * 17.3;
    const shade = t.squares[Math.min(4, 1 + Math.floor((i / total) * 4))];
    card.add(card.square(x, 72, 14, t.squares[0]), card.square(x, 72, 14, shade, card.show('p', 0.8 + i * 0.05)));
  }
  card.add(card.text(36, 122, 'Everything up-to-date', { fill: t.muted, cls: card.show('f', 4.6) }));
  return card;
}

// ---------- status, resultados e ficha ----------

function status(t) {
  const { status: info } = config;
  const card = new Card(1280, 110, t, `Status: ${info.text}. ${info.detail}.`);
  const dot = info.open ? t.squares[3] : t.muted;
  card.frames.set(
    'pulse',
    '@keyframes pulse{0%,100%{opacity:.25;transform:scale(1)}50%{opacity:0;transform:scale(2.4)}}.pulse{animation:pulse 2s infinite}' +
      '@keyframes blink{0%,49%{opacity:1}50%,100%{opacity:0}}.blink{animation:blink 1.1s steps(1) infinite}',
  );
  card.add(card.text(36, 62, '$', { weight: 700, fill: t.accent }), card.text(62, 62, 'status', { fill: t.muted }));
  card.add(`<rect class="pulse" x="174" y="44" width="22" height="22" rx="5" fill="${dot}"/>`, card.square(174, 44, 22, dot));
  card.add(card.text(212, 63, info.text, { size: 26, weight: 700 }));
  const after = 212 + info.text.length * 15.6 + 26;
  card.add(card.text(after, 62, info.detail, { size: 20, fill: t.muted, cls: card.show('f', 0.6) }));
  card.add(`<rect class="blink" x="${n(after + info.detail.length * 12 + 14)}" y="44" width="12" height="22" fill="${t.accent}"/>`);
  return card;
}

const GLYPHS = {
  ...LETTERS,
  0: '01110 10001 10011 10101 11001 10001 01110', 1: '00100 01100 00100 00100 00100 00100 01110',
  2: '01110 10001 00001 00010 00100 01000 11111', 3: '11110 00001 00001 01110 00001 00001 11110',
  4: '00010 00110 01010 10010 11111 00010 00010', 5: '11111 10000 11110 00001 00001 10001 01110',
  6: '00110 01000 10000 11110 10001 10001 01110', 7: '11111 00001 00010 00100 01000 01000 01000',
  8: '01110 10001 10001 01110 10001 10001 01110', 9: '01110 10001 10001 01111 00001 00010 01100',
  '%': '11001 11010 00010 00100 01000 01011 10011', '+': '00000 00100 00100 11111 00100 00100 00000',
};

function highlights(t) {
  const items = config.highlights;
  const card = new Card(1280, 300, t, `Highlights: ${items.map((h) => `${h.value} ${h.label}`).join('; ')}`);
  card.title('highlights', 'git log --stat');
  const width = 1208 / items.length;
  const cell = 11.5;
  items.forEach((item, k) => {
    const chars = [...item.value.toUpperCase()];
    for (const c of chars) if (!GLYPHS[c]) throw new Error(`No pixel glyph for "${c}" in highlights.`);
    const cols = chars.length * 6 - 1;
    const left = 36 + k * width + (width - 16 - cols * cell) / 2;
    const start = 0.4 + k * 0.7;
    chars.forEach((c, i) =>
      GLYPHS[c].split(' ').forEach((line, row) =>
        [...line].forEach((bit, col) => {
          const x = left + (i * 6 + col) * cell;
          const y = 92 + row * cell;
          if (bit === '1') card.add(card.square(x, y, cell * 0.86, t.squares[3], card.show('p', start + (i * 6 + col) * 0.03 + row * 0.01), 1.6));
        }),
      ),
    );
    const center = 36 + k * width + (width - 16) / 2;
    wrap(item.label, 24).forEach((line, i) =>
      card.add(card.text(center, 214 + i * 26, line, { size: 18, fill: i ? t.muted : t.text, anchor: 'middle', cls: card.show('f', start + 1.1) })),
    );
  });
  return card;
}

function character(t, data) {
  const info = config.character;
  const goal = Math.max(1000, Math.ceil((data.total + 1) / 1000) * 1000);
  const card = new Card(1280, 330, t, `${info.classes} (${info.subclasses}), level ${info.level}, ${info.alignment}. XP ${data.total} of ${goal}.`);
  card.title('character', 'cat sheet.md', data.sample);

  const facts = [
    ['class', info.classes],
    ['subclass', info.subclasses],
    ['level', String(info.level)],
    ['alignment', info.alignment],
  ];
  facts.forEach(([key, value], i) =>
    card.add(`<g class="${card.show('f', 0.4 + i * 0.3)}">${card.text(36, 104 + i * 35, key, { size: 18, fill: t.muted })}${card.text(170, 104 + i * 35, value, { size: 20, weight: 700 })}</g>`),
  );

  // Barra de XP: contribuições do último ano até o próximo milhar.
  card.add(card.text(36, 248, 'XP', { size: 18, fill: t.muted }), card.text(560, 248, `${data.total} / ${goal}`, { size: 18, anchor: 'end' }));
  const filled = Math.round((data.total / goal) * 26);
  for (let i = 0; i < 26; i++) {
    card.add(card.square(36 + i * 20.5, 264, 17, t.squares[0], '', 3.5));
    if (i < filled) card.add(card.square(36 + i * 20.5, 264, 17, t.squares[Math.min(4, 2 + Math.floor((i / 26) * 3))], card.show('p', 1.4 + i * 0.09), 3.5));
  }

  // Atributos: cada ponto de 0 a 20 vira um quadrado.
  info.abilities.forEach((a, i) => {
    const y = 94 + i * 37;
    const at = 0.8 + i * 0.35;
    card.add(`<g class="${card.show('f', at)}">${card.text(640, y + 15, a.name, { size: 18, weight: 700 })}${card.text(690, y + 15, String(a.score), { size: 18, fill: t.accent })}</g>`);
    for (let p = 0; p < 20; p++) {
      const x = 728 + p * 13.6;
      card.add(card.square(x, y, 11, t.squares[0], '', 2.4));
      if (p < a.score) card.add(card.square(x, y, 11, t.squares[p < 10 ? 2 : p < 16 ? 3 : 4], card.show('p', at + p * 0.04), 2.4));
    }
    card.add(card.text(1004, y + 15, a.note, { size: 17, fill: t.muted, cls: card.show('f', at + 0.6) }));
  });
  return card;
}

// ---------- saída ----------

const data = await loadData();
const cards = new URL('cards/', dir);
await rm(cards, { recursive: true, force: true });
await mkdir(cards, { recursive: true });

// Cada linha é um grupo de cards lado a lado.
const rows = [
  [{ file: 'header', draw: header, width: '100%' }],
  ...(config.status ? [[{ file: 'status', draw: status, width: '100%' }]] : []),
  [{ file: 'about', draw: about, width: '100%' }],
  ...(config.highlights?.length ? [[{ file: 'highlights', draw: highlights, width: '100%' }]] : []),
  [{ file: 'stack', draw: stack, width: '100%' }],
  [
    { file: 'stats', draw: (t) => stats(t, data), width: '49%' },
    { file: 'languages', draw: (t) => languages(t, data), width: '49%' },
  ],
  [{ file: 'streak', draw: (t) => streak(t, data), width: '100%' }],
  ...(config.character ? [[{ file: 'character', draw: (t) => character(t, data), width: '100%' }]] : []),
];
if (config.projects.length) {
  rows.push([{ file: 'projects', draw: projectsTitle, width: '100%' }]);
  const items = config.projects.map((item, i) => ({ file: `project-${i + 1}`, draw: project(item), width: '49%', url: item.url }));
  for (let i = 0; i < items.length; i += 2) rows.push(items.slice(i, i + 2));
}
rows.push(config.links.map((item, i) => ({ file: `link-${i + 1}`, draw: link(item), width: '23%', url: item.url })));
rows.push([{ file: 'footer', draw: footer, width: '100%' }]);

let readme = '<!-- Generated by profile/render.mjs. Edit profile/config.json instead. -->\n';
for (const row of rows) {
  const html = [];
  for (const { file, draw, width, url } of row) {
    let alt = '';
    for (const [theme, colors] of Object.entries(THEMES)) {
      const card = draw(colors);
      alt = card.label;
      await writeFile(new URL(`${file}-${theme}.svg`, cards), await card.svg());
    }
    const picture =
      `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${file}-dark.svg">` +
      `<img src="profile/cards/${file}-light.svg" width="${width}" alt="${esc(alt)}"></picture>`;
    html.push(url ? `<a href="${esc(url)}">${picture}</a>` : picture);
  }
  readme += `\n<p align="center">\n  ${html.join('\n  ')}\n</p>\n`;
}
await writeFile(new URL('README.md', root), readme);
console.log(`Rendered ${rows.flat().length * 2} cards${data.sample ? ' with sample data' : ''}.`);
