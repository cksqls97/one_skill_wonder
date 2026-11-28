# 픽셀 아트 생성 프롬프트 (ChatGPT 이미지 생성용)

사이버펑크 픽셀 아트 에셋을 ChatGPT로 만들기 위한 프롬프트 모음입니다.
프롬프트 본문은 영어로 썼습니다. 이미지 모델은 영어 지시를 더 정확히 따르기 때문입니다.

**받아야 할 에셋 목록, 번호, 진행 상태는 [ASSET_TRACKER.md](ASSET_TRACKER.md)에 있습니다.**

## 사용 방법 (먼저 읽기)

1. **새 대화창**을 열고, 모든 에셋을 **같은 대화창에서** 이어서 요청합니다. 대화가 바뀌면 스타일이 달라집니다.
2. 각 프롬프트 맨 위의 `[STYLE RULES 붙이기]` 줄은 글자 그대로 넣지 말고, **1번 항목의 STYLE RULES 블록 전체로 바꿔서** 붙입니다.
3. `{ }`로 된 부분(예: `{ANIMATION}`)은 표의 값으로 바꿔 넣습니다.
4. 2번 항목 이후의 요청에는 **기준 캐릭터 이미지를 첨부**합니다.
5. 받은 결과는 손대지 말고 원본 PNG 그대로 `assets/raw/{번호}_{이름}.png`로 저장합니다(번호는 현황판 참고). 크기, 격자, 색은 후처리에서 맞춥니다.

### 결과물에서 확인할 것 (이것만 맞으면 합격)
| 확인 | 기준 |
|---|---|
| 생김새 | 기준 캐릭터와 같은 인물로 보이는가 (머리, 바이저, 코트, 칼 색) |
| 배경 | 단색 녹색이고, 바닥이나 그림자, 글자가 없는가 |
| 외곽선 | 어두운 외곽선이 끊기지 않았는가 |
| 프레임 | 요청한 개수만큼 가로 한 줄로, 서로 겹치지 않게 놓였는가 |
| 동작 | 프레임 순서대로 동작이 이어지는가, 발 위치가 크게 튀지 않는가 |

**정상이니 신경 쓰지 않아도 되는 것:** 이미지 전체 크기, 블록 크기가 지정과 다른 것, 색이 팔레트보다 많은 것(압축 노이즈), 캐릭터가 지정 크기보다 조금 큰 것. 모두 후처리에서 맞춥니다.

## 0. 먼저 알아둘 점

### 이미지 생성 모델의 한계와 대응
| 한계 | 대응 |
|---|---|
| 진짜 1픽셀 단위 그림이 아니라 "픽셀처럼 보이는" 그림이 나옴. 격자가 어긋나고 경계가 번짐 | **확대된 격자**로 요청(예: 1칸 = 8×8 블록). 받은 뒤 정수배로 축소하고 팔레트로 색을 맞추는 후처리를 함 |
| 같은 캐릭터를 여러 장 만들면 생김새가 달라짐 | **같은 대화창**에서 이어 요청하고, 첫 결과를 "기준 이미지"로 다시 올려 "이 캐릭터와 똑같이"라고 지시 |
| 애니메이션 프레임끼리 자세가 튐 | 한 번에 한 애니메이션(한 줄)만 요청. 그래도 어긋나면 핵심 프레임만 쓰고 나머지는 보정 |
| 투명 배경이 잘 안 나옴 | **단색 크로마키 배경(#00FF00)** 으로 요청하고, 받은 뒤 배경을 지움. 그래서 팔레트에는 순수 녹색을 넣지 않음 |
| 이미지 안 글자가 깨짐 | 이미지에 글자를 넣지 않음. 키 이름(Q, W 등)과 숫자는 게임에서 폰트로 그림 |

### 후처리 (받은 뒤 할 일)
1. 크로마키 배경(#00FF00) 제거
2. 격자 배율(예: 8)로 **최근접 이웃(nearest neighbor)** 축소 → 실제 픽셀 크기로
3. 아래 팔레트로 색 고정(양자화)
4. 프레임을 격자대로 잘라 스프라이트시트로 정리

이 과정은 `node tools/art/process.mjs [번호들]`로 자동 처리합니다(설정은 `tools/art/sprites.json`, 결과는 `public/assets/sprites/`와 `manifest.json`). 팔레트 양자화는 하지 않고, 축소할 때 칸마다 가장 많이 나온 색을 써서 도트 경계를 살립니다. 배경과 섞인 녹색 기는 팔레트의 유일한 녹색 계열인 민트 쪽으로 보정합니다.

### 라이선스
- 생성 이미지를 상업적으로 쓸 수 있는지는 사용 중인 ChatGPT 요금제의 **현재 이용 약관**을 직접 확인해 주세요.
- 프롬프트에 **실존 게임, 작품, 캐릭터 이름을 넣지 마세요**(예: 특정 사이버펑크 게임 제목). 비슷한 결과물이 나와 저작권 문제가 생길 수 있습니다.

---

## 0-1. 첫 결과로 정한 크기 기준

기준 캐릭터 첫 결과를 측정해 보니 블록이 약 11~12px, 캐릭터가 약 40×54 도트로 나왔습니다(요청은 8px 블록, 32×32).
그 디테일을 살리기 위해 크기 기준을 다음처럼 키웠습니다. 블록 크기는 모델이 정확히 지키지 않으므로 후처리에서 격자를 찾아 맞춥니다.

| 대상 | 프레임 크기 (도트) | 요청 블록 | 프레임 1칸 (이미지 px) | 한 장에 최대 |
|---|---|---|---|---|
| 플레이어, 일반 적 | 64×64 (캐릭터 키 약 48~56) | 4 | 256 | 6프레임 (1536px) |
| 보스 | 128×128 | 2 | 256 | 6프레임 |
| 바닥 타일 | 32×32 | 6 | 192 | 8열 × 4행 (1536×768) |
| 스킬 아이콘 | 32×32 | 8 | 256 | 1개 |
| 이펙트 | 32 또는 64 | 8 또는 4 | 256 | 6프레임 |

ChatGPT 이미지는 최대 1536px 너비로 나오므로, 6프레임이 넘는 애니메이션은 두 장으로 나눠 요청합니다.

## 1. 공통 스타일 블록 (모든 프롬프트 앞에 붙임)

모든 요청에 똑같이 붙여서 스타일을 통일합니다.

```text
STYLE RULES (apply to every image):
- Genre: cyberpunk, neon-lit night city. Original design, not based on any existing game or franchise.
- Art: crisp pixel art, top-down 3/4 view (camera looking down at about 45 degrees), like a classic 16-bit action RPG.
- Hard pixel edges only: no anti-aliasing, no blur, no gradients, no soft shadows, no dithering noise.
- 1-pixel dark outline (#0b0d17) around characters and objects.
- Use ONLY this palette (17 colors):
  #0b0d17 #141a2e #1f2a44 #2e3b5e #8b93b0 #f2f5ff
  #05d9e8 #00ffd5 #7a04eb #b967ff #ff2a6d #ff6ec7
  #ffd319 #ff9e3d #ff3b3b #3d2c1e #d9a07a
- Lighting: dark base colors with bright neon accents that look like they glow.
- Background: flat solid #00FF00 (chroma key), nothing else. No floor, no shadow on the background, no text, no watermark.
- Pixel grid: every art pixel is drawn as an exact square block of the size I specify, aligned to a perfect grid.
```

### 팔레트 용도
| 색 | 용도 |
|---|---|
| `#0b0d17` `#141a2e` `#1f2a44` `#2e3b5e` | 외곽선, 어두운 바닥과 그림자, 금속 |
| `#8b93b0` `#f2f5ff` | 금속 하이라이트, 빛나는 중심부 |
| `#05d9e8` `#00ffd5` | **플레이어 계열**(카타나, 검기), 청록 네온 |
| `#7a04eb` `#b967ff` | **회오리 계열**, 보라 네온 |
| `#ff2a6d` `#ff6ec7` | **적 계열**, 마젠타 네온 |
| `#ffd319` `#ff9e3d` | 경고, 장판, 폭발, 쿨타임 |
| `#ff3b3b` | 체력, 위험 |
| `#3d2c1e` | 가죽, 천 등 무채색 보조 |
| `#d9a07a` | 피부 (얼굴, 손) |

---

## 2. 기준 캐릭터부터 (가장 먼저)

**플레이어 캐릭터 한 장을 먼저 만들어 마음에 들 때까지 다듬고**, 이후 모든 요청에 이 이미지를 첨부해서 기준으로 씁니다.

> 확정: 첫 결과(사이버 검객 3방향, 청록 네온 카타나)를 기준 이미지로 씁니다. `assets/raw/001_player_reference.png`로 보관해 주세요.

```text
[STYLE RULES 붙이기]

Create a character concept sheet for the player character.
Character: a cyber swordsman ("sword master"). Lean build, short dark coat with glowing cyan seams,
light armor plates on shoulders and forearms, a visor that glows cyan, and a single-edged katana
whose blade glows cyan (#05d9e8 / #00ffd5). Calm, confident stance.
Show the SAME character in 3 views side by side: facing down (toward camera), facing up (away), facing right.
Each view is a 64x64 pixel sprite (the character is about 54 pixels tall), each art pixel drawn as a 4x4 block,
so each view occupies exactly 256x256 pixels. Leave 64 pixels of #00FF00 between views.
```

마음에 들지 않으면 같은 대화에서 "코트를 더 짧게", "카타나를 더 길게"처럼 한 가지씩 고쳐 달라고 하세요.

---

## 3. 플레이어 애니메이션 (4방향 = 아래, 위, 옆. 왼쪽은 게임에서 좌우 반전)

기준 이미지를 첨부하고, **한 번에 한 애니메이션, 한 방향(한 줄)씩** 요청합니다.

```text
[STYLE RULES 붙이기]
Use the attached image as the exact character reference. Keep the same design, proportions and colors.

Create a sprite strip: {ANIMATION} animation, facing {DIRECTION}.
{FRAMES} frames in a single horizontal row, left to right in playback order.
Each frame is a 64x64 pixel sprite (character about 54 pixels tall, same size as the reference), each art pixel drawn as a 4x4 block (256x256 per frame),
frames placed edge to edge with no gaps. The character's feet stay at the same position in every frame.
The character faces {DIRECTION} in EVERY frame, including the attack frames (do not turn sideways).
{MOTION}

IMPORTANT: This image contains ONLY this one animation strip, as large as possible across the full image width.
Do not combine it with other animations. No titles, labels, frame numbers, headers, panels or borders.
```

> 한 번에 **하나의 동작, 하나의 방향만** 요청하세요. 여러 개를 한 번에 요청하면 ChatGPT가 한 장에 모아 그려서 캐릭터가 작아집니다(실제로 1536×1024 한 장에 10개 동작이 들어가 캐릭터가 약 140px로 작아진 사례가 있었습니다).

| 애니메이션 | {FRAMES} | {MOTION} |
|---|---|---|
| idle (대기) | 4 | `Subtle breathing loop, coat edge sways slightly, katana held low, blade glow pulses.` |
| run (달리기) | 6 | `Running loop, katana held back in one hand, coat trailing behind.` |
| slash (기본 베기) | 4 | `Quick horizontal katana slash: wind-up, swing, follow-through, recover. A thin cyan arc trail on frames 2-3.` |
| cast (투사체 스킬) | 4 | `Sword swing that launches an energy wave in the facing direction: wind-up, release, hold, recover. The energy wave stays small, only a launch flash near the blade.` |
| spin (회전 스킬) | 4 | `Full 360-degree spinning slash, one quarter turn per frame, violet (#b967ff) motion trail.` |
| hurt (피격) | 2 | `Recoil backward, visor flickers.` |

{DIRECTION}은 `down (toward camera)`, `up (away from camera)`, `right`를 각각 씁니다. 총 6 애니메이션 × 3방향 = 이미지 18개입니다.

---

## 4. 적 3종

기준 캐릭터 이미지를 첨부해서 같은 스타일임을 알려 줍니다(캐릭터 자체를 따라 하라는 뜻이 아님을 명시).

### 4-1. 근접 적 (64×64)
```text
[STYLE RULES 붙이기]
Match the art style of the attached image (same pixel scale, outline and palette), but a different character.

Enemy: a street thug cyborg with a glowing magenta (#ff2a6d) stun baton, hunched aggressive pose,
bulky mechanical arm, hood. Hostile and readable at small size.
Create a sprite strip facing down: idle (2 frames) then walk (4 frames), 6 frames in one row.
(Ask for the attack (3 frames) as a separate image with the same settings.)
Each frame 64x64 pixels, character slightly shorter than the reference player, each art pixel a 4x4 block (256x256 per frame), no gaps.
```

### 4-2. 원거리 적 (64×64)
```text
[STYLE RULES 붙이기]
Match the art style of the attached image (same pixel scale, outline and palette), but a different character.

Enemy: a slim gunner android with a long rifle, single glowing magenta eye, keeps distance.
Create a sprite strip facing down: idle (2 frames), walk (4 frames), 6 frames in one row.
(Ask for aim-and-shoot (3 frames, muzzle flash #ffd319 on frame 2) as a separate image with the same settings.)
Each frame 64x64 pixels, each art pixel a 4x4 block (256x256 per frame), no gaps.
```

### 4-3. 보스 (128×128)
```text
[STYLE RULES 붙이기]
Match the art style of the attached image (same pixel scale, outline and palette), but a different character.

Boss: a heavy samurai mech, twice the size of the player, armored plates with magenta (#ff2a6d) and orange (#ff9e3d) neon lines,
a huge energy blade. Intimidating but readable.
Create a sprite strip facing down: idle (2 frames), walk (4 frames), 6 frames in one row.
(Ask for heavy slash (4 frames) as a separate image with the same settings.)
Each frame 128x128 pixels, each art pixel a 2x2 block (256x256 per frame), no gaps.
```

같은 방식으로 `facing up`, `facing right` 버전도 요청합니다.

---

## 5. 바닥 타일 (32×32)

```text
[STYLE RULES 붙이기]
Create a top-down floor tileset for a cyberpunk street at night.
A grid of 8 columns x 4 rows of tiles. Each tile is 32x32 pixels, each art pixel a 6x6 block (192x192 per tile, 1536x768 total),
tiles edge to edge with no gaps. Tiles must connect seamlessly to each other.
Row 1: plain dark asphalt variations (4) and metal floor plate variations (4).
Row 2: cyan neon floor lines - horizontal, vertical, corner, crossing, end caps.
Row 3: drain grate, manhole, cracked asphalt, puddle reflecting magenta neon, oil stain, cable on floor, warning stripes (#ffd319), arrow marking.
Row 4: edge/wall-base tiles: dark wall bottom edge for top, bottom, left, right, and 4 inner corners.
Use only the dark palette colors for the base, with small neon accents.
```

---

## 6. UI 틀

이미지 안에 글자를 넣지 않습니다. 키 이름과 숫자는 게임에서 폰트로 그립니다.

```text
[STYLE RULES 붙이기]
Create pixel art UI elements for a cyberpunk action game HUD. No text, no letters, no numbers anywhere.
Arrange on one sheet with #00FF00 background, elements separated by at least 32 pixels.
Each art pixel is a 4x4 block.
1. Skill slot frame, 32x32 pixels: dark (#141a2e) square with a thin cyan (#05d9e8) neon border, empty center. 3 states side by side: normal, ready (brighter glow), disabled (grey #2e3b5e border).
2. Health bar frame, 96x10 pixels: empty dark bar with angular cyberpunk end caps. Plus a separate fill strip 92x6 in red (#ff3b3b).
3. Panel 9-slice, 48x48 pixels: dark translucent-looking panel with cut corners and a thin magenta (#ff2a6d) edge, designed to stretch.
4. Small enemy health bar, 24x4 pixels, frame only.
```

---

## 7. 스킬 에셋 템플릿 (스킬 6개와 a/b 방향 확정 후)

스킬마다 **아이콘 1개 + 이펙트 시트 1~3개**가 필요합니다. 아래 틀의 `{ }`를 채워 씁니다.

### 7-1. 스킬 아이콘 (32×32)
```text
[STYLE RULES 붙이기]
Create a skill icon, 32x32 pixels, each art pixel an 8x8 block (256x256 total).
Skill: "{SKILL_NAME_EN}" - {ONE_LINE_DESCRIPTION}.
Main color: {SKILL_COLOR}. Dark background inside the icon (#141a2e), no frame, no text.
A single bold, readable symbol that shows the motion of the skill.
```

### 7-2. 스킬 이펙트 시트
```text
[STYLE RULES 붙이기]
Create a visual effect sprite strip (no character, effect only).
Effect: {EFFECT_DESCRIPTION}.
Main color {SKILL_COLOR}, bright core #f2f5ff, it should look like glowing neon energy.
{FRAMES} frames in one row, each frame {SIZE}x{SIZE} pixels, each art pixel a {BLOCK}x{BLOCK} block, no gaps.
```

### 7-3. 지금 있는 두 스킬로 채운 예시

| 에셋 | {EFFECT_DESCRIPTION} | 색 | 프레임 / 크기 |
|---|---|---|---|
| 검기 날리기 아이콘 | `Sword Wave - a crescent energy blade flying forward` | `#05d9e8` | 32 |
| 검기 투사체 | `a crescent-shaped energy blade flying to the right, slight flicker` | `#05d9e8` | 4 / 32 |
| 분열 (a 방향) | `one crescent energy blade splitting into three smaller blades fanning out` | `#05d9e8` | 4 / 32 |
| 장판 (b 방향) | `a lingering circular field of crackling cyan energy on the ground, seen from above at 45 degrees, looping` | `#00ffd5` | 6 / 64 |
| 회귀 잔상 (4피스) | `a translucent afterimage of the crescent blade flying back to the left, ghostly and fragmented` | `#00ffd5` | 4 / 32 |
| 회오리 베기 아이콘 | `Whirlwind Slash - a ring of blade arcs around a center point` | `#b967ff` | 32 |
| 회오리 회전 | `a full circular slash ring around an empty center, rotating, seen from above at 45 degrees` | `#b967ff` | 4 / 64 |
| 칼바람 장판 (a 방향) | `swirling violet wind blades on the ground in a circle, looping` | `#b967ff` | 6 / 64 |
| 폭풍 방출 (b 방향) | `an expanding shockwave ring burst from the center` | `#7a04eb` | 5 / 64 |
| 잔상 분신 (4피스) | `a translucent ghost silhouette of a swordsman spinning, flickering` | `#b967ff` | 4 / 32 |
| 검흔 폭발 (장신구 3피스) | `a small X-shaped slash mark that flashes and bursts` | `#ff6ec7` | 5 / 32 |

크기별 {BLOCK}: 32픽셀이면 8, 64픽셀이면 4.

---

## 8. 만들 순서 추천

1. 기준 캐릭터 (2번 항목) — 스타일이 여기서 정해집니다
2. 바닥 타일 (5번 항목) — 화면 분위기를 빨리 확인
3. 플레이어 idle, run (3번 항목)
4. 적 3종 (4번 항목)
5. UI 틀 (6번 항목)
6. 스킬 6개와 a/b 방향 확정 후: 아이콘, 공격 모션, 이펙트 (7번 항목)

받은 이미지는 `assets/raw/` 같은 폴더에 원본 그대로 모아 주세요. 후처리와 게임 연결은 제가 하겠습니다.
