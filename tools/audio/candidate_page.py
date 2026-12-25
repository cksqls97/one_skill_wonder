"""효과음 후보를 선택 페이지용으로 다듬음: 앞 침묵을 자르고 크기를 비슷하게 맞춘 mp3와 파형 목록(sounds.js), 소리를 한 파일에 담은 것(audio.js).

사용: python tools/audio/candidate_page.py  (먼저 node tools/audio/candidates.mjs, ffmpeg와 numpy 필요)
고른 소리는 여기서 나온 mp3를 그대로 public/assets/audio에 복사합니다.
"""
import base64
import json
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "assets/raw/audio_candidates"
OUT = SRC / "page"
RATE = 44100
# 가장 큰 0.2초의 세기를 이 값(dBFS)에 맞추고, 튀는 봉우리는 CEILING에서 눌러 줌
TARGET_DB, CEILING, LOUD_WINDOW = -15, 0.97, 0.2
# 앞쪽 침묵: 가장 큰 값의 이 비율보다 작은 구간을 자르고 조금만 남김
SILENCE, LEAD = 0.02, 0.01
BARS = 48
# heard인 소리는 작은 스피커에서 들리는 부분(이 Hz 위)만으로 크기를 잼
HEARD_HZ = 150


def process(job):
    src, name, heard = job
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(src), "-ac", "2", "-ar", str(RATE), "-f", "f32le", "-"], capture_output=True, check=True).stdout
    a = np.frombuffer(raw, np.float32).reshape(-1, 2)
    mono = np.abs(a).max(axis=1)
    loud = np.nonzero(mono > mono.max() * SILENCE)[0]
    a = a[max(0, loud[0] - int(LEAD * RATE)) : loud[-1] + 1]
    n = int(LOUD_WINDOW * RATE)
    m = a
    if heard:
        f = np.fft.rfft(a, axis=0)
        f[np.fft.rfftfreq(len(a), 1 / RATE) < HEARD_HZ] = 0
        m = np.fft.irfft(f, len(a), axis=0)
    power = np.convolve((m**2).mean(axis=1), np.ones(n) / n, "same").max()
    a = a * 10 ** ((TARGET_DB - 10 * np.log10(power)) / 20)
    a = CEILING * np.tanh(a / CEILING)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(RATE), "-ac", "2", "-i", "-", "-b:a", "128k", str(OUT / f"{name}.mp3")], input=a.astype(np.float32).tobytes(), check=True)
    peaks = np.array([np.sqrt((x**2).mean()) for x in np.array_split(a, BARS)])
    return name, [int(max(4, 100 * p / peaks.max())) for p in peaks], len(a) / RATE


def main():
    OUT.mkdir(exist_ok=True)
    groups = json.loads((Path(__file__).parent / "candidates.json").read_text(encoding="utf8"))["groups"]
    sounds = [s for g in groups for s in g["sounds"]]
    jobs = [(SRC / f"{s['id']}_{i + 1}.mp3", f"{s['id']}_{i + 1}", s.get("heard")) for s in sounds for i in range(len(s["list"]))]
    jobs += [(ROOT / f"public/assets/audio/{n}.mp3", f"now_{n}", False) for n in {s["now"] for s in sounds if s["now"]}]
    with ThreadPoolExecutor(6) as pool:
        done = {name: (wave, seconds) for name, wave, seconds in pool.map(process, jobs)}
    page = [
        {**{k: g[k] for k in ("name", "note") if k in g}, "sounds": [
            {"id": s["id"], "title": s["title"], "now": s["now"], "wait": int(s["duration"] * 1000), **({"nowWave": done[f"now_{s['now']}"][0]} if s["now"] else {}),
             "list": [[c[0], c[1], done[f"{s['id']}_{i + 1}"][0]] for i, c in enumerate(s["list"])]} for s in g["sounds"]]}
        for g in groups
    ]
    (OUT / "sounds.js").write_text("self.SOUNDS=" + ",\n".join(json.dumps(g, ensure_ascii=False, separators=(",", ":")) for g in page).join(["[", "]"]) + ";\n", encoding="utf8")
    audio = {name: base64.b64encode((OUT / f"{name}.mp3").read_bytes()).decode() for name in done}
    (OUT / "audio.js").write_text("self.AUDIO=" + json.dumps(audio, separators=(",\n", ":")) + ";\n", encoding="utf8")
    short = [f"{n} {s:.2f}초" for n, (_, s) in done.items() if s < 0.3]
    print(f"{len(done)}개", "너무 짧음:" if short else "", *short)


main()
