import fs from 'node:fs';
import path from 'node:path';

const targetDir = path.resolve(process.cwd(), 'public', 'vad');
fs.mkdirSync(targetDir, { recursive: true });

const vadDist = path.resolve(process.cwd(), 'node_modules', '@ricky0123', 'vad-web', 'dist');
const ortDist = path.resolve(process.cwd(), 'node_modules', 'onnxruntime-web', 'dist');

const filesToCopy = [
  { srcDir: vadDist, name: 'silero_vad_v5.onnx' },
  { srcDir: vadDist, name: 'silero_vad_legacy.onnx' },
  { srcDir: vadDist, name: 'vad.worklet.bundle.min.js' },
];

if (fs.existsSync(ortDist)) {
  for (const name of fs.readdirSync(ortDist)) {
    if (name.startsWith('ort-wasm') && (name.endsWith('.wasm') || name.endsWith('.mjs'))) {
      filesToCopy.push({ srcDir: ortDist, name });
    }
  }
}

let copied = 0;
for (const { srcDir, name } of filesToCopy) {
  const src = path.join(srcDir, name);
  const dest = path.join(targetDir, name);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, dest);
    copied += 1;
  }
}

console.log(`Copied ${copied} Silero VAD / ONNX WASM assets to ${targetDir}`);
