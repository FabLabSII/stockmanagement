import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function polar(cx, cy, r, deg) {
  const rad = (deg - 90) * Math.PI / 180;
  return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
}

function gearPath(cx, cy, outerR, innerR, numTeeth, toothHalf) {
  const sector = 360 / numTeeth;
  const gap = (sector - 2 * toothHalf) / 2;
  let d = '';
  for (let i = 0; i < numTeeth; i++) {
    const base = i * sector;
    const pts = [
      polar(cx, cy, innerR, base - toothHalf - gap),
      polar(cx, cy, outerR, base - toothHalf),
      polar(cx, cy, outerR, base + toothHalf),
      polar(cx, cy, innerR, base + toothHalf + gap),
    ];
    pts.forEach(([x, y], j) => {
      d += (i === 0 && j === 0 ? 'M' : 'L') + ` ${x.toFixed(2)} ${y.toFixed(2)} `;
    });
  }
  return d + 'Z';
}

const cx = 256, cy = 222;
const gear = gearPath(cx, cy, 148, 108, 10, 11);

// 3D printer nozzle
const bodyW = 42, bodyH = 46;
const bodyX = cx - bodyW / 2, bodyY = cy - 52;
const taperTopW = 42, taperBotW = 12, taperH = 28;
const taperY = bodyY + bodyH;
const nozzle = [
  `M ${bodyX} ${bodyY}`,
  `L ${bodyX + bodyW} ${bodyY}`,
  `L ${bodyX + bodyW} ${bodyY + bodyH}`,
  `L ${cx + taperTopW / 2} ${taperY}`,
  `L ${cx + taperBotW / 2} ${taperY + taperH}`,
  `L ${cx - taperBotW / 2} ${taperY + taperH}`,
  `L ${cx - taperTopW / 2} ${taperY}`,
  `L ${bodyX} ${bodyY + bodyH}`,
  'Z',
].join(' ');

const dotY = taperY + taperH + 12;

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#1e1b4b"/>
      <stop offset="100%" stop-color="#4338ca"/>
    </linearGradient>
    <linearGradient id="gg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="100%" stop-color="#c7d2fe"/>
    </linearGradient>
  </defs>

  <rect width="512" height="512" rx="96" fill="url(#bg)"/>

  <!-- Grid -->
  <line x1="128" y1="0" x2="128" y2="512" stroke="white" stroke-opacity="0.04" stroke-width="1"/>
  <line x1="256" y1="0" x2="256" y2="512" stroke="white" stroke-opacity="0.04" stroke-width="1"/>
  <line x1="384" y1="0" x2="384" y2="512" stroke="white" stroke-opacity="0.04" stroke-width="1"/>
  <line x1="0" y1="128" x2="512" y2="128" stroke="white" stroke-opacity="0.04" stroke-width="1"/>
  <line x1="0" y1="256" x2="512" y2="256" stroke="white" stroke-opacity="0.04" stroke-width="1"/>
  <line x1="0" y1="384" x2="512" y2="384" stroke="white" stroke-opacity="0.04" stroke-width="1"/>

  <!-- Gear -->
  <path d="${gear}" fill="url(#gg)" opacity="0.95"/>

  <!-- Hub cutout -->
  <circle cx="${cx}" cy="${cy}" r="70" fill="url(#bg)"/>

  <!-- Nozzle -->
  <path d="${nozzle}" fill="white" opacity="0.95"/>

  <!-- Filament drop -->
  <circle cx="${cx}" cy="${dotY}" r="7" fill="#818cf8"/>

  <!-- Circuit traces left -->
  <polyline points="72,388 72,420 112,420" fill="none" stroke="#818cf8" stroke-width="3" stroke-opacity="0.6" stroke-linejoin="round"/>
  <circle cx="112" cy="420" r="5" fill="#818cf8" fill-opacity="0.7"/>
  <line x1="130" y1="402" x2="162" y2="402" stroke="#818cf8" stroke-width="2.5" stroke-opacity="0.4"/>
  <circle cx="162" cy="402" r="4" fill="#818cf8" fill-opacity="0.5"/>

  <!-- Circuit traces right -->
  <polyline points="440,388 440,420 400,420" fill="none" stroke="#818cf8" stroke-width="3" stroke-opacity="0.6" stroke-linejoin="round"/>
  <circle cx="400" cy="420" r="5" fill="#818cf8" fill-opacity="0.7"/>
  <line x1="382" y1="402" x2="350" y2="402" stroke="#818cf8" stroke-width="2.5" stroke-opacity="0.4"/>
  <circle cx="350" cy="402" r="4" fill="#818cf8" fill-opacity="0.5"/>

  <!-- SII -->
  <text x="256" y="478" text-anchor="middle"
    font-family="Arial,Helvetica,sans-serif"
    font-weight="900" font-size="68" letter-spacing="8"
    fill="white" opacity="0.92">SII</text>
</svg>`;

const root = path.resolve(__dirname, '..');
const publicDir = path.resolve(root, 'public');
fs.mkdirSync(publicDir, { recursive: true });
fs.writeFileSync(path.join(publicDir, 'logo.svg'), svg);
console.log('SVG logo written to public/logo.svg');

// Convert SVG → PNG using @resvg/resvg-js
const { Resvg } = await import('@resvg/resvg-js');

function render(size) {
  return new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng();
}

// ── PWA icons ────────────────────────────────────────────────────────────────
for (const [size, name] of [[180, 'apple-touch-icon.png'], [192, 'icon-192.png'], [512, 'icon-512.png']]) {
  fs.writeFileSync(path.join(publicDir, name), render(size));
  console.log(`PWA: ${name} (${size}x${size})`);
}

// ── Android mipmap icons ─────────────────────────────────────────────────────
const androidRes = path.resolve(root, 'android/app/src/main/res');
if (fs.existsSync(androidRes)) {
  const densities = [
    ['mipmap-mdpi',    48],
    ['mipmap-hdpi',    72],
    ['mipmap-xhdpi',   96],
    ['mipmap-xxhdpi',  144],
    ['mipmap-xxxhdpi', 192],
  ];
  for (const [folder, size] of densities) {
    const dest = path.join(androidRes, folder, 'ic_launcher.png');
    fs.writeFileSync(dest, render(size));
    const destRound = path.join(androidRes, folder, 'ic_launcher_round.png');
    fs.writeFileSync(destRound, render(size));
    console.log(`Android: ${folder}/ic_launcher.png (${size}x${size})`);
  }
} else {
  console.log('Android platform not found, skipping Android icons.');
}
