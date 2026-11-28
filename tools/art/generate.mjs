#!/usr/bin/env node
/**
 * Codex CLI(ChatGPT 구독 로그인)로 에셋 이미지를 생성합니다. API 키를 쓰지 않습니다.
 *
 * 사용: node tools/art/generate.mjs <번호들> [--concurrency 2] [--force] [--dry-run]
 *   번호들: 101 / 101-106 / 101,104,110 (docs/ASSET_TRACKER.md 번호)
 *   --concurrency: 동시에 돌릴 Codex 수 (기본 2, 최대 4)
 *   --force: 이미 파일이 있어도 다시 생성
 *   --dry-run: 실제로 실행하지 않고 프롬프트만 출력
 *
 * 결과: assets/raw/{번호}_{이름}.png, 로그: tools/art/logs/{번호}.log
 *
 * Codex는 읽기 전용(-s read-only)으로 실행해 이미지만 만들게 하고, 프로젝트 파일은 건드리지 못하게 합니다.
 * 생성된 이미지는 Codex 폴더($CODEX_HOME/generated_images/{세션 ID}/)에 저장되며,
 * 이 스크립트가 출력에서 세션 ID를 읽어 그 폴더의 이미지를 복사합니다 (동시 실행해도 섞이지 않음).
 */
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const RAW_DIR = join(ROOT, 'assets', 'raw');
const LOG_DIR = join(ROOT, 'tools', 'art', 'logs');
const JOBS_FILE = join(ROOT, 'tools', 'art', 'asset_jobs.json');
const CODEX_HOME = process.env.CODEX_HOME || join(homedir(), '.codex');
const MAX_CONCURRENCY = 4;
const DEFAULT_CONCURRENCY = 2;
const JOB_TIMEOUT_MS = 10 * 60 * 1000;
/** 이 변수들이 있으면 구독 대신 API 요금으로 처리될 수 있으므로 자식 프로세스에서 지움 */
const BILLING_ENV_VARS = ['OPENAI_API_KEY', 'OPENAI_BASE_URL', 'OPENAI_ORG_ID', 'OPENAI_PROJECT_ID', 'CODEX_ACCESS_TOKEN'];
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

function parseArgs(argv) {
  const opts = { ids: [], concurrency: DEFAULT_CONCURRENCY, force: false, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--concurrency') opts.concurrency = Math.min(MAX_CONCURRENCY, Math.max(1, Number(argv[++i])));
    else if (a === '--force') opts.force = true;
    else if (a === '--dry-run') opts.dryRun = true;
    else {
      for (const part of a.split(',')) {
        const m = part.match(/^(\d+)-(\d+)$/);
        if (m) for (let n = Number(m[1]); n <= Number(m[2]); n++) opts.ids.push(String(n).padStart(3, '0'));
        else if (part) opts.ids.push(part.padStart(3, '0'));
      }
    }
  }
  return opts;
}

/** 전역 설치된 codex의 실제 JS 진입점 (Windows의 .ps1/.cmd 래퍼를 거치지 않기 위해) */
function findCodexEntry() {
  const npmRoot = spawnSync('npm root -g', { encoding: 'utf8', shell: true });
  const entry = join(npmRoot.stdout.trim(), '@openai', 'codex', 'bin', 'codex.js');
  if (!existsSync(entry)) throw new Error(`Codex CLI를 찾을 수 없음: ${entry} (npm install -g @openai/codex)`);
  return entry;
}

function childEnv() {
  const env = { ...process.env };
  for (const k of BILLING_ENV_VARS) delete env[k];
  return env;
}

function findRef(id) {
  const file = readdirSync(RAW_DIR).find((f) => f.startsWith(`${id}_`) && f.endsWith('.png'));
  if (!file) throw new Error(`참조 이미지 ${id}_*.png가 assets/raw에 없음`);
  return join(RAW_DIR, file);
}

function buildImagePrompt(cfg, job) {
  const template = cfg.templates[job.template];
  if (!template) throw new Error(`알 수 없는 템플릿: ${job.template}`);
  const motion = cfg.motions[job.motion] ?? {};
  const vars = {
    animation: job.motion,
    direction: cfg.directions[job.direction] ?? job.direction,
    frames: String(motion.frames ?? job.frames ?? ''),
    // 작업별 동작 설명이 있으면 공통 설명보다 우선 (방향 문제 보정용)
    motion: job.motionText ?? motion.motion ?? '',
    // 적, UI 등 작업별 값
    ...(job.vars ?? {}),
  };
  const body = template.replace(/\{(\w+)\}/g, (_, k) => {
    if (!(k in vars)) throw new Error(`${job.id}: 템플릿 값 {${k}} 없음`);
    return vars[k];
  });
  return `${cfg.style}\n\n${body}`;
}

function buildCodexPrompt(imagePrompt) {
  return [
    'You are generating ONE game art asset. Follow these steps exactly:',
    '1. Use your built-in image generation tool (imagegen) exactly once to create ONE image from the IMAGE PROMPT below.',
    '   The attached images are references, used as the IMAGE PROMPT describes.',
    '2. Do not write, modify or delete any files, and do not run shell commands. Just generate the image.',
    '3. Reply with only one line: DONE',
    '',
    'IMAGE PROMPT:',
    '<<<',
    imagePrompt,
    '>>>',
  ].join('\n');
}

function checkLogin(entry) {
  const r = spawnSync(process.execPath, [entry, 'login', 'status'], { encoding: 'utf8', env: childEnv() });
  const text = `${r.stdout}${r.stderr}`;
  if (!/ChatGPT/i.test(text)) throw new Error(`Codex가 ChatGPT 계정으로 로그인되어 있지 않음: ${text.trim()}\n→ codex login 으로 ChatGPT 로그인`);
}

/** Codex 출력의 세션 ID로, 그 세션이 만든 이미지 중 가장 최근 것을 찾음 */
function findGeneratedImage(output) {
  const sid = output.match(/session id:\s*(\S+)/)?.[1];
  if (!sid) return null;
  const dir = join(CODEX_HOME, 'generated_images', sid);
  if (!existsSync(dir)) return null;
  const pngs = readdirSync(dir)
    .filter((f) => f.toLowerCase().endsWith('.png'))
    .map((f) => join(dir, f))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  return pngs[0] ?? null;
}

function runJob(entry, job, prompt, refs, outFile) {
  return new Promise((resolveJob) => {
    const started = Date.now();
    const logFile = join(LOG_DIR, `${job.id}.log`);
    // 프롬프트는 표준 입력으로 전달 (-i는 여러 파일을 받으므로 맨 뒤에)
    const args = [entry, 'exec', '-C', ROOT, '-s', 'read-only', '--skip-git-repo-check', '-o', join(LOG_DIR, `${job.id}.last.txt`), '-i', ...refs];
    const child = spawn(process.execPath, args, { env: childEnv(), cwd: ROOT });
    let output = '';
    child.stdout.on('data', (d) => (output += d));
    child.stderr.on('data', (d) => (output += d));
    const timer = setTimeout(() => child.kill(), JOB_TIMEOUT_MS);
    child.stdin.end(prompt);
    child.on('close', (code) => {
      clearTimeout(timer);
      writeFileSync(logFile, `# ${job.id} ${job.name}\n# exit ${code}\n\n## PROMPT\n${prompt}\n\n## OUTPUT\n${output}`);
      const generated = findGeneratedImage(output);
      if (generated) copyFileSync(generated, outFile);
      const ok =
        !!generated &&
        existsSync(outFile) &&
        statSync(outFile).mtimeMs >= started &&
        readFileSync(outFile).subarray(0, 4).equals(PNG_MAGIC);
      resolveJob({ job, ok, code, seconds: Math.round((Date.now() - started) / 1000), logFile });
    });
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.ids.length === 0) {
    console.log('사용: node tools/art/generate.mjs 101-106 [--concurrency 2] [--force] [--dry-run]');
    process.exit(1);
  }
  const cfg = JSON.parse(readFileSync(JOBS_FILE, 'utf8'));
  const byId = new Map(cfg.jobs.map((j) => [j.id, j]));
  const unknown = opts.ids.filter((id) => !byId.has(id));
  if (unknown.length) throw new Error(`작업 목록에 없는 번호: ${unknown.join(', ')}`);
  mkdirSync(LOG_DIR, { recursive: true });

  const tasks = [];
  for (const id of opts.ids) {
    const job = byId.get(id);
    const outFile = join(RAW_DIR, `${job.id}_${job.name}.png`);
    if (existsSync(outFile) && !opts.force) {
      console.log(`건너뜀 ${id}: 이미 있음 (${relative(ROOT, outFile)}). 다시 만들려면 --force`);
      continue;
    }
    tasks.push({ job, prompt: buildCodexPrompt(buildImagePrompt(cfg, job)), refs: job.refs.map(findRef), outFile });
  }
  if (tasks.length === 0) return;

  if (opts.dryRun) {
    for (const t of tasks) console.log(`\n=== ${t.job.id} → ${relative(ROOT, t.outFile)}\n참조: ${t.refs.map((r) => relative(ROOT, r)).join(', ')}\n${t.prompt}`);
    return;
  }

  const entry = findCodexEntry();
  checkLogin(entry);
  console.log(`생성 시작: ${tasks.length}개, 동시 ${opts.concurrency}개 (ChatGPT 구독 사용량에서 차감)`);

  const results = [];
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const t = tasks[next++];
      console.log(`→ ${t.job.id} ${t.job.name} 시작`);
      const r = await runJob(entry, t.job, t.prompt, t.refs, t.outFile);
      console.log(`${r.ok ? '✔' : '✘'} ${r.job.id} (${r.seconds}초)${r.ok ? '' : ` 실패: 로그 ${relative(ROOT, r.logFile)}`}`);
      results.push(r);
    }
  };
  await Promise.all(Array.from({ length: Math.min(opts.concurrency, tasks.length) }, worker));
  const failed = results.filter((r) => !r.ok);
  console.log(`\n완료: 성공 ${results.length - failed.length} / 실패 ${failed.length}`);
  if (failed.length) process.exitCode = 1;
}

main().catch((e) => {
  console.error(`오류: ${e.message}`);
  process.exit(1);
});
