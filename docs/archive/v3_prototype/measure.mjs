import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
// main.js 끝에 probe를 붙여 묶음
const dir = process.argv[2] ?? 'src';
writeFileSync(`${dir}/probe_main.js`, readFileSync(`${dir}/main.js`, 'utf8') + readFileSync('probe.js', 'utf8'));
writeFileSync('build_p.mjs', readFileSync('build.mjs', 'utf8').replace("'src/main.js'", `'${dir}/probe_main.js'`).replace("'index.html'", "'probe.html'").replace(/out\.js/g, 'out_p.js'));
spawnSync('node', ['build_p.mjs'], { stdio: 'inherit' });
writeFileSync('shot_p.mjs', readFileSync('shot.mjs', 'utf8').replace('/index.html?', '/probe.html?').replace("await ev(`window.__hold = 1; new", "0 && await ev(`window.__hold = 1; new").replace('const u = await', "console.log(JSON.stringify(await ev('window.__hold=1,__p.measure()'), null, 1)); const u = 0 && await"));
const r = spawnSync('node', ['shot_p.mjs', 'x|scene=sweep|1', 'y|scene=duel|1'], { encoding: 'utf8' }); console.log(r.stdout, r.stderr);
