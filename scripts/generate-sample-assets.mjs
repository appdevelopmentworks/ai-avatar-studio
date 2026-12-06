import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const OUTPUT_ROOT = path.resolve(process.cwd(), 'assets', 'sample-character');
const SHEETS_DIR = path.join(OUTPUT_ROOT, 'sheets');
const MOTIONS_DIR = path.join(OUTPUT_ROOT, 'motions');

const STATE_CONFIGS = [
  { name: 'idle', bgHex: '0x0f172a', accentHex: '0x38bdf8', pulseHz: 0.5 },
  { name: 'listening', bgHex: '0x0c1f2e', accentHex: '0x22d3ee', pulseHz: 1.0 },
  { name: 'thinking', bgHex: '0x1e1b4b', accentHex: '0xa78bfa', pulseHz: 1.5 },
  { name: 'speaking_neutral', bgHex: '0x0f2438', accentHex: '0x60a5fa', pulseHz: 2.0 },
  { name: 'speaking_serious', bgHex: '0x271525', accentHex: '0xf43f5e', pulseHz: 2.2 },
  { name: 'speaking_smile', bgHex: '0x0d2b24', accentHex: '0x34d399', pulseHz: 2.0 },
  { name: 'explaining', bgHex: '0x241d0f', accentHex: '0xfbbf24', pulseHz: 1.8 },
];

function ensureFfmpegAvailable() {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
  } catch {
    console.error('ffmpeg が見つかりません。PATH に ffmpeg を通してから再実行してください。');
    process.exit(1);
  }
}

function generateFrontBust(outputPath) {
  const filter = [
    'color=c=#0f172a:s=512x512:d=1',
    'drawbox=x=166:y=92:w=180:h=180:color=#38bdf8@0.25:t=fill',
    'drawbox=x=186:y=112:w=140:h=140:color=#e2e8f0@0.85:t=fill',
    'drawbox=x=218:y=164:w=22:h=14:color=#0f172a:t=fill',
    'drawbox=x=272:y=164:w=22:h=14:color=#0f172a:t=fill',
    'drawbox=x=232:y=212:w=48:h=8:color=#0284c7:t=fill',
    'drawbox=x=136:y=288:w=240:h=210:color=#1e293b:t=fill',
    'drawbox=x=236:y=288:w=40:h=120:color=#38bdf8@0.65:t=fill',
  ].join(',');

  execFileSync(
    'ffmpeg',
    ['-y', '-f', 'lavfi', '-i', filter, '-frames:v', '1', outputPath],
    { stdio: 'ignore' }
  );
}

function generateStateVideo({ name, bgHex, accentHex, pulseHz }) {
  const outputPath = path.join(MOTIONS_DIR, `${name}.webm`);
  const bgColor = `#${bgHex.slice(2)}`;
  const accentColor = `#${accentHex.slice(2)}`;

  // Animated stylized avatar silhouette + pulsing aura ring & mouth bar so state transitions are visibly distinct
  const mouthHeightExpr = name.startsWith('speaking') || name === 'explaining'
    ? `10+18*abs(sin(2*PI*${pulseHz}*t))`
    : '6';

  const filter = [
    `color=c=${bgColor}:s=512x512:r=24:d=2`,
    `drawbox=x=146:y=72:w=220:h=220:color=${accentColor}@0.22:t=fill`,
    `drawbox=x=186:y=112:w=140:h=140:color=#e2e8f0@0.90:t=fill`,
    `drawbox=x=218:y=164:w=22:h=14:color=#0f172a:t=fill`,
    `drawbox=x=272:y=164:w=22:h=14:color=#0f172a:t=fill`,
    `drawbox=x=230:y=208:w=52:h=${mouthHeightExpr}:color=${accentColor}:t=fill`,
    `drawbox=x=136:y=288:w=240:h=210:color=#1e293b@0.92:t=fill`,
    `drawbox=x=236:y=288:w=40:h=130:color=${accentColor}@0.75:t=fill`,
    `drawbox=x=24:y=468:w='464*(0.5+0.5*sin(2*PI*${pulseHz}*t))':h=10:color=${accentColor}@0.85:t=fill`,
  ].join(',');

  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-f',
      'lavfi',
      '-i',
      filter,
      '-c:v',
      'libvpx-vp9',
      '-b:v',
      '220k',
      '-pix_fmt',
      'yuv420p',
      '-an',
      outputPath,
    ],
    { stdio: 'ignore' }
  );
}

function main() {
  ensureFfmpegAvailable();
  fs.mkdirSync(SHEETS_DIR, { recursive: true });
  fs.mkdirSync(MOTIONS_DIR, { recursive: true });

  console.log('Generating sample character placeholder assets...');
  generateFrontBust(path.join(SHEETS_DIR, 'front_bust.png'));

  for (const cfg of STATE_CONFIGS) {
    generateStateVideo(cfg);
    console.log(`  - motions/${cfg.name}.webm`);
  }

  console.log(`Done: ${OUTPUT_ROOT}`);
}

main();
