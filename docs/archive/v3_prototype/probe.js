
// 측정: 관절 자리를 매 프레임 적어 떨림(가속이 프레임마다 뒤집히는 크기)과 디딘 발의 미끄러짐을 잼
window.__p.measure = (secs = 12) => {
  const v = new T.Vector3(), rows = {}, slip = {}, prev = new Map();
  const put = (k, id, x, y, z) => { (rows[k] ??= new Map()); const m = rows[k]; if (!m.has(id)) m.set(id, []); m.get(id).push([x, y, z]); };
  clock = 0; reset(); C.x = C.z = 0;
  for (let i = 0; i < secs * 60; i++) {
    step(1 / 60); F.time.value += 1 / 60; camera(1 / 60);
    const all = [{ m: you, kind: 'hero', id: 'you' }, ...foes.map((f) => ({ m: f.m, kind: f.kind, id: f.m.root.id })), ...(boss ? [{ m: boss.m, kind: 'weaver', id: 'boss' }] : [])];
    for (const a of all) {
      a.m.root.updateMatrixWorld(true);
      for (const [n, b] of [['head', a.m.head], ['hips', a.m.hips], ['hand', a.m.hR]]) { b.getWorldPosition(v); put(a.kind + ' ' + n, a.id, v.x, v.y, v.z); }
      for (const n of ['tL', 'tR']) {
        a.m[n].getWorldPosition(v); const key = a.id + n, o = prev.get(key);
        const s = a.m.root.scale.x, low = v.y < 4.1 * s; // 땅에 닿은 발목 높이
        if (o && low && o[3]) (slip[a.kind] ??= []).push(Math.hypot(v.x - o[0], v.z - o[2]) * 60);
        prev.set(key, [v.x, v.y, v.z, low]);
      }
    }
  }
  const out = {};
  for (const [k, m] of Object.entries(rows)) {
    let n = 0, rev = 0, sum = 0;
    for (const p of m.values()) for (let i = 3; i < p.length; i++) {
      const d = (j, c) => p[j][c] - 2 * p[j - 1][c] + p[j - 2][c], a = [0, 1, 2].map((c) => d(i, c)), b = [0, 1, 2].map((c) => d(i - 1, c));
      n++; const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2], la = Math.hypot(...a), lb = Math.hypot(...b); if (la > 40 || lb > 40) continue;
      if (dot < 0 && Math.min(la, lb) > 0.15) rev++; sum += dot < 0 ? Math.min(la, lb) : 0;
    }
    out[k] = [+(rev / n * 60).toFixed(2), +(sum / n).toFixed(4)];
  }
  for (const [k, s] of Object.entries(slip)) { s.sort((a, b) => a - b); out[k + ' 발 미끄러짐'] = s.length ? [+s[s.length >> 1].toFixed(1), +s[Math.floor(s.length * 0.9)].toFixed(1)] : null; }
  return out;
};
