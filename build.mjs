import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

let html = read('index.html');
const fontCss = read('font.css');
const stylesCss = read('styles.css');
const appJs = read('app.js');
const favicon = fs.readFileSync(path.join(ROOT, 'assets', 'favicon.svg'));

const iconData = `data:image/svg+xml;base64,${favicon.toString('base64')}`;
const styleTag = `<style>\n${fontCss}\n${stylesCss}\n  </style>`;
const scriptTag = `<script>\n${appJs}\n  </script>`;

const replacements = [
  ['<link rel="icon" href="assets/favicon.svg" type="image/svg+xml">', `<link rel="icon" href="${iconData}" type="image/svg+xml">`],
  ['  <link rel="stylesheet" href="font.css">\n  <link rel="stylesheet" href="styles.css">', styleTag],
  ['  <script src="app.js" defer></script>', scriptTag]
];

for (const [from, to] of replacements) {
  if (!html.includes(from)) throw new Error(`Expected source not found: ${from.slice(0, 60)}`);
  // Use a function replacement so `$&`, `$$`, `$'` inside the code are not treated as patterns.
  html = html.replace(from, () => to);
}

const output = path.join(ROOT, 'mental-health-care.html');
fs.writeFileSync(output, html, 'utf8');
const size = fs.statSync(output).size;
console.log(`Built ${output}`);
console.log(`${(size / 1024).toFixed(1)} KB`);
