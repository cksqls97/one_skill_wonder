// node strip.mjs "이름|설정|시작초|장수|간격프레임|sx,sy,sw,sh(0~1)|칸수|미리실행 js"  연속 장면을 한 장에
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
let s = readFileSync('shot.mjs', 'utf8');
s = s.replace("const [name, q, secs] = spec.split('|');", "const [name, q, secs, n, gap, crop, cols, pre] = spec.split('|');").replace(/__p\.run\(\$\{secs\}\)/, '(__p.run(${secs}),${pre||0})')
 .replace(/const u = await ev\(.*\r?\n/, () => `const u = await ev(\`(() => { const c=document.getElementById('c'),[a,b,w,h]=[\${crop}],W=Math.round(c.width*w),H=Math.round(c.height*h),o=document.createElement('canvas'),k=\${cols}; o.width=W*k;o.height=H*Math.ceil(\${n}/k);const g=o.getContext('2d'); for(let i=0;i<\${n};i++){ __p.adv(i?\${gap}:0); g.drawImage(c,c.width*a,c.height*b,W,H,(i%k)*W,Math.floor(i/k)*H,W,H);} return o.toDataURL('image/png'); })()\`);\n`);
s = s.replace("if (q.includes('bench'))", "if (q.includes('bench')) console.log('COST', JSON.stringify(await ev('__p.cost()')));\n  if (q.includes('bench'))");
writeFileSync('strip_run.mjs', s);
const r = spawnSync('node', ['strip_run.mjs', ...process.argv.slice(2)], { encoding: 'utf8' }); console.log(r.stdout, r.stderr);
