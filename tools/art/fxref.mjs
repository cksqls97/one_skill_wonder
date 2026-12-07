// 이펙트 자료 묶음 (2026-12-05): pixelfx로 강화할 원본 이펙트를 이미지 파일로 tools/art/fxref/<이름>/ 에 모음.
//   sheet.png 게임 시트 (원본 그림을 process.mjs로 처리한 것, 강화의 기준)
//   f00.png … 시트의 프레임 하나씩
//   ref.json  프레임 크기·수·밀도·원본 번호, raw = 원본 그림 파일(assets/raw, 용량이 커서 복사하지 않음)
// pixelfx 이펙트 osw/enhance가 sheet.png를 읽어 원본 픽셀을 그대로 그린 뒤 강화함.
// 게임 시트가 이미 pixelfx로 바뀐 이펙트는 기준이 원본이 아니므로 건너뜀(원본 그림으로 다시 처리한 뒤 실행).
// 사용: node tools/art/fxref.mjs [이름…]  (없으면 pixelfx.json effects의 모든 이름)
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createImage, decodePng, encodePng } from './png.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const cfg = JSON.parse(readFileSync(path.join(here, 'sprites.json'), 'utf8'));
const jobs = JSON.parse(readFileSync(path.join(here, 'asset_jobs.json'), 'utf8')).jobs;
const pfx = JSON.parse(readFileSync(path.join(here, 'pixelfx.json'), 'utf8'));
const outDir = path.join(root, cfg.output);
const manifest = JSON.parse(readFileSync(path.join(outDir, 'manifest.json'), 'utf8'));
const rawDir = path.join(root, 'assets', 'raw');
const refDir = path.join(here, 'fxref');

const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(pfx.effects);
let made = 0;
for (const name of names) {
  const job = jobs.find((j) => j.name === name);
  const m = manifest[name];
  if (!job || !m) throw new Error(`${name}: 작업이나 시트 없음`);
  if (String(m.source ?? '').startsWith('pixelfx')) {
    console.log(`건너뜀 ${name}: 게임 시트가 이미 pixelfx (원본 그림으로 다시 처리한 뒤 실행)`);
    continue;
  }
  const dir = path.join(refDir, name);
  mkdirSync(dir, { recursive: true });
  const raw = readdirSync(rawDir).find((f) => f.startsWith(`${job.id}_`) && f.endsWith('.png'));
  copyFileSync(path.join(outDir, m.file), path.join(dir, 'sheet.png'));
  const sheet = decodePng(readFileSync(path.join(dir, 'sheet.png')));
  for (let i = 0; i < m.frames; i++) {
    const f = createImage(m.frameWidth, m.frameHeight);
    for (let y = 0; y < m.frameHeight; y++)
      for (let x = 0; x < m.frameWidth; x++) {
        const s = (y * sheet.width + i * m.frameWidth + x) * 4, d = (y * m.frameWidth + x) * 4;
        for (let k = 0; k < 4; k++) f.data[d + k] = sheet.data[s + k];
      }
    writeFileSync(path.join(dir, `f${String(i).padStart(2, '0')}.png`), encodePng(f));
  }
  writeFileSync(path.join(dir, 'ref.json'), JSON.stringify({ name, source: job.id, raw: raw ? `assets/raw/${raw}` : null, frameWidth: m.frameWidth, frameHeight: m.frameHeight, frames: m.frames, density: m.density ?? 1 }, null, 2) + '\n');
  made++;
}
console.log(`자료 묶음 ${made}개 → ${path.relative(root, refDir)}`);
