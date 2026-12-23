# 에셋 현황판

픽셀 아트 에셋을 번호로 관리합니다. 프롬프트는 [ART_PROMPTS.md](ART_PROMPTS.md)의 해당 항목을 씁니다.
받은 원본은 `assets/raw/{번호}_{이름}.png`로 저장합니다(예: `assets/raw/101_player_idle_down.png`).
**게임 적용 (M3):** 82개 모두 `node tools/art/process.mjs`로 후처리해 게임에 적용했습니다. 이펙트 비고의 "게임에 입힌 뒤 최종 확인"은 실제 화면에서 크기와 방향을 보며 `data/visuals.json`으로 조정합니다.

## 상태 표시
| 표시 | 뜻 |
|---|---|
| ✅ | 합격 (후처리만 하면 사용 가능) |
| 🔁 | 다시 받아야 함 (이유는 비고) |
| ⏳ | 아직 안 받음 |
| 📎 | 참고용으로만 보관 |
| 🔒 | 보류 (스킬 6개와 a/b 방향 확정 후 요청) |

## 진행 요약
| 구분 | 전체 | ✅ | 🔁 | ⏳ | 🔒 |
|---|---|---|---|---|---|
| 기준 (0xx) | 1 | 1 | 0 | 0 | 0 |
| 플레이어 (1xx) | 33 | 33 | 0 | 0 | 0 |
| 적 (2xx) | 18 | 18 | 0 | 0 | 0 |
| 타일·환경 (3xx) | 13 | 13 | 0 | 0 | 0 |
| UI (4xx) | 13 | 13 | 0 | 0 | 0 |
| 적 공격 이펙트 (431~435) | 5 | 5 | 0 | 0 | 0 |
| 타격 이펙트 (1401·1402) | 2 | 2 | 0 | 0 | 0 |
| 단계별 적·공격 이펙트·구르기 (155~159, 1001~1315, 1421~1448) | 234 | 234 | 0 | 0 | 0 |
| 스킬 (5xx) | 74 | 74 | 0 | 0 | 0 |
| 궁극기 (6xx) | 30 | 30 | 0 | 0 | 0 |
| 세팅별 변형 (7xx) | 18 | 18 | 0 | 0 | 0 |
| 궁극기 공통 (8xx) | 5 | 5 | 0 | 0 | 0 |
| 8방향 대각선 | 22 | 22 | 0 | 0 | 0 |
| 기상기 동작 네온 바이저 검객 (160~162) | 3 | 0 | 0 | 3 | 0 |
| 네온 검무희 동작 (1501~, 51장) | 51 | 0 | 0 | 51 | 0 |
| 최종 방화벽 아이기스·감시 노드 (1261~1276) | 14 | 14 | 0 | 0 | 0 |
| 커널 게이트 케르베로스 (1281~1288) | 8 | 8 | 0 | 0 | 0 |
| **합계** | **544** | **490** | **0** | **54** | **0** |

전체 526개 중 472개 완료 (90%). **2026-12-14:** 커널 게이트 전용 보스 케르베로스(1281~1288) 8장 추가. **2026-12-13:** 최종 방화벽 전용 보스 아이기스(1261~1268)와 감시 노드(1271~1276) 14장 추가. **2026-12-05 캐릭터 그림 보류:** 검객 2dimg2motion 시트 48장과 기상기 1장(160)은 만들었지만 검무희·기상기가 다 만들어질 때까지 게임에 넣지 않음(assets/raw는 예전 그림으로 되돌림, 새 시트는 생성 폴더 보관). 지금 게임에 들어간 재작업은 이펙트(pixelfx)뿐. **2026-12-05 재작업:** (1) 플레이어(네온 바이저 검객) 동작 시트 48장(대기·달리기·베기·시전·회전·발도·돌진·소환·구르기·피격 × 방향)을 2dimg2motion 방식(기준 그림 1장 → 핵심 자세 4장 → 사이 프레임 8장, 대기·달리기 13장 반복·나머지 14장, Codex 생성, 시트마다 기준 셀로 배율 맞춤)으로 다시 만듦. 이전 그림은 assets/raw/history. 기상기(160~162)와 네온 검무희(1501~)는 ChatGPT 그림 생성 사용 한도에 걸려 남음(한도가 풀리면 이어서). (2) 이펙트 111종은 원본 그림을 기반으로 pixelfx가 강화(자료 tools/art/fxref, pixelfx 이펙트 osw/enhance: 원본 픽셀 그대로 + 번짐 사이 프레임·하얀 심·불꽃·잔상·빛, 목록 tools/art/pixelfx.json). 그 가운데 107종은 원본을 참고해 같은 컨셉으로 pixelfx로 새로 그림(기본 베기 6종 tools/pixelfx/src/fx/osw/basic-*.js, 나머지 101종 공통 엔진 osw/compose + pixelfx.json 설계), 사람 형체가 그려진 4종만 원본 기반 강화. 2026-12-04: 플레이어 달리기(104~106, 136, 137)를 보폭 큰 8프레임으로 다시 생성(이전 그림은 git 기록에 남아 있음). 이 밖에 색 바꾼 시트 145개(궁극기·스킬 아이콘 포함)는 tools/art/sprites.json recolors로 자동 생성. 2026-11-29: 후처리에 정리 단계(팔레트 맞춤, 잡색·외딴 점 제거)를 넣어 전체를 다시 처리함(바닥 타일 제외). 2026-11-28에 스킬 기본/a/b 이미지 세트와 궁극기 에셋 52개를 추가했습니다.

**디자인 기준 이미지:** 플레이어 001, 근접 적 201, 원거리 적 211, 보스 221. 같은 대상을 다시 만들 때 첫 번째로 첨부합니다(`asset_jobs.json`의 `enemy_ref` 템플릿).

**생성 방법:** `node tools/art/generate.mjs <번호들>` (Codex CLI + ChatGPT 구독, API 키 사용 안 함). 작업 정의는 `tools/art/asset_jobs.json`.

---

## 0xx 기준과 참고
| 번호 | 에셋 | 프롬프트 | 상태 | 비고 |
|---|---|---|---|---|
| 001 | 기준 캐릭터 3방향 시트 | 2번 항목 | ✅ | 사이버 검객. 모든 요청에 첨부. 파일 `001_player_reference.png` |
| 090 | 플레이어 동작 모음 시트 (10개 동작) | - | 📎 | 해상도가 낮아 게임용으로는 불가. 포즈 참고용으로 다음 요청에 첨부. 파일 `090_player_anim_contact_sheet.png` |

## 1xx 플레이어 애니메이션 (프롬프트 3번 항목, 프레임 64×64)
119~130은 새 스킬 4개(발도 일섬, 섬광 돌진, 천공 연격, 부유검)용 동작입니다.
| 번호 | 동작 | 방향 | 프레임 | 상태 | 비고 |
|---|---|---|---|---|---|
| 101 | idle 대기 | 아래 | 4 | ✅ | Codex 생성. 캐릭터 약 580px로 큼 |
| 102 | idle 대기 | 위 | 4 | ✅ | Codex 생성. 101보다 약 15% 작음 → 후처리에서 높이 맞춤 |
| 103 | idle 대기 | 오른쪽 | 4 | ✅ | Codex 생성 |
| 104 | run 달리기 | 아래 | 6 | ✅ | Codex 생성. 캐릭터가 대기 동작보다 작음 → 후처리에서 높이 맞춤 |
| 105 | run 달리기 | 위 | 6 | ✅ | Codex 생성 |
| 106 | run 달리기 | 오른쪽 | 6 | ✅ | Codex 생성. 달리기 중 발 위치가 위아래로 흔들림(약 6도트), 달리기라 허용 |
| 107 | slash 기본 베기 | 아래 | 4 | ✅ | Codex 생성 |
| 108 | slash 기본 베기 | 위 | 4 | ✅ | Codex 생성 |
| 109 | slash 기본 베기 | 오른쪽 | 4 | ✅ | Codex 생성 |
| 110 | cast 투사체 시전 | 아래 | 4 | ✅ | Codex 생성. 1차는 옆으로 찔러서 재생성 → 정면 내리찌르기로 합격 |
| 111 | cast 투사체 시전 | 위 | 4 | ✅ | Codex 생성 |
| 112 | cast 투사체 시전 | 오른쪽 | 4 | ✅ | Codex 생성 |
| 113 | spin 회전 | 아래 | 4 | ✅ | Codex 생성 |
| 114 | spin 회전 | 위 | 4 | ✅ | Codex 생성 |
| 115 | spin 회전 | 오른쪽 | 4 | ✅ | Codex 생성 |
| 116 | hurt 피격 | 아래 | 2 | ✅ | Codex 생성. 이미지 비율 2:1, 캐릭터가 큼 → 높이 맞춤 |
| 117 | hurt 피격 | 위 | 2 | ✅ | Codex 생성. 두 프레임 차이가 작음(짧은 동작이라 허용) |
| 118 | hurt 피격 | 오른쪽 | 2 | ✅ | Codex 생성. 1차는 비스듬한 정면이라 재생성 → 옆모습으로 합격 |
| 119 | iaido 발도 | 아래 | 4 | ✅ | Codex 생성 |
| 120 | iaido 발도 | 위 | 4 | ✅ | Codex 생성 |
| 121 | iaido 발도 | 오른쪽 | 4 | ✅ | Codex 생성 |
| 122 | dash 돌진 | 아래 | 4 | ✅ | Codex 생성 |
| 123 | dash 돌진 | 위 | 4 | ✅ | Codex 생성 |
| 124 | dash 돌진 | 오른쪽 | 4 | ✅ | Codex 생성 |
| 125 | thrust 연속 찌르기 | 아래 | 4 | ✅ | Codex 생성. 1차는 찌르기가 옆으로 나가 재생성 → 정면 아래 찌르기로 합격 |
| 126 | thrust 연속 찌르기 | 위 | 4 | ✅ | Codex 생성 |
| 127 | thrust 연속 찌르기 | 오른쪽 | 4 | ✅ | Codex 생성. 1차는 몸이 정면에 가까워 재생성 → 옆모습으로 합격 |
| 128 | summon 비검 소환 | 아래 | 4 | ✅ | Codex 생성 |
| 129 | summon 비검 소환 | 위 | 4 | ✅ | Codex 생성 |
| 130 | summon 비검 소환 | 오른쪽 | 4 | ✅ | Codex 생성 |

## 2xx 적 (프롬프트 4번 항목)
| 번호 | 적 | 이미지 | 방향 | 상태 | 비고 |
|---|---|---|---|---|---|
| 201 | 근접 사이보그 (64×64) | idle 2 + walk 4 | 아래 | ✅ | Codex 생성. **근접 적 디자인 기준** (재생성 시 첨부) |
| 202 | 근접 사이보그 | attack 3 | 아래 | ✅ | Codex 생성. 1차는 얼굴이 드러나 디자인 달라서 201 기준으로 재생성 |
| 203 | 근접 사이보그 | idle 2 + walk 4 | 위 | ✅ | Codex 생성 |
| 204 | 근접 사이보그 | attack 3 | 위 | ✅ | Codex 생성. 1차 디자인 차이(청록 이음선), 2차 정면으로 나와 뒷모습 지정 후 3차 합격 |
| 205 | 근접 사이보그 | idle 2 + walk 4 | 오른쪽 | ✅ | Codex 생성 |
| 206 | 근접 사이보그 | attack 3 | 오른쪽 | ✅ | Codex 생성 |
| 211 | 원거리 안드로이드 (64×64) | idle 2 + walk 4 | 아래 | ✅ | Codex 생성. **원거리 적 디자인 기준** (흰 머리, 마젠타 외눈) |
| 212 | 원거리 안드로이드 | aim-and-shoot 3 | 아래 | ✅ | Codex 생성 |
| 213 | 원거리 안드로이드 | idle 2 + walk 4 | 위 | ✅ | Codex 생성 |
| 214 | 원거리 안드로이드 | aim-and-shoot 3 | 위 | ✅ | Codex 생성. 1차 다른 디자인이라 211 기준으로 재생성 |
| 215 | 원거리 안드로이드 | idle 2 + walk 4 | 오른쪽 | ✅ | Codex 생성. 1차 다른 디자인, 2차 정면 자세 → 옆모습 지정 후 3차 합격 |
| 216 | 원거리 안드로이드 | aim-and-shoot 3 | 오른쪽 | ✅ | Codex 생성. 1차 다른 디자인이라 211 기준으로 재생성 |
| 221 | 보스 사무라이 메카 (128×128) | idle 2 + walk 4 | 아래 | ✅ | Codex 생성. **보스 디자인 기준** |
| 222 | 보스 사무라이 메카 | heavy slash 4 | 아래 | ✅ | Codex 생성 |
| 223 | 보스 사무라이 메카 | idle 2 + walk 4 | 위 | ✅ | Codex 생성 |
| 224 | 보스 사무라이 메카 | heavy slash 4 | 위 | ✅ | Codex 생성 |
| 225 | 보스 사무라이 메카 | idle 2 + walk 4 | 오른쪽 | ✅ | Codex 생성 |
| 226 | 보스 사무라이 메카 | heavy slash 4 | 오른쪽 | ✅ | Codex 생성 |

## 3xx 바닥 타일 (프롬프트 5번 항목)
| 번호 | 에셋 | 상태 | 비고 |
|---|---|---|---|
| 301 | 사이버펑크 거리 타일 8×4 | ✅ | 타일 사이 검은 구분선은 후처리에서 제거. 아래쪽 꺾임, T자 갈림은 회전/반전으로 만듦. 파일 `301_tiles_street.png` |

## 4xx UI (프롬프트 6번 항목)
| 번호 | 에셋 | 상태 | 비고 |
|---|---|---|---|
| 401 | UI 틀 시트 (스킬 슬롯 3상태, 체력바, 패널, 적 체력바) | ✅ | Codex 생성 |
| 411 | 장비 아이콘 · 투구 | ✅ | 2026-12-03 UI 개편. 밝은 금속색으로 그려 게임에서 아이템 색으로 물들임 (item_icon 템플릿) |
| 412 | 장비 아이콘 · 갑옷 | ✅ | 〃 |
| 413 | 장비 아이콘 · 장갑 | ✅ | 〃 |
| 414 | 장비 아이콘 · 신발 | ✅ | 〃 |
| 415 | 장비 아이콘 · 목걸이 | ✅ | 〃 |
| 416 | 장비 아이콘 · 반지 | ✅ | 〃 |
| 417 | 장비 아이콘 · 귀걸이 | ✅ | 〃 |
| 418 | 장비 아이콘 · 무기(카타나) | ✅ | 〃 |
| 419 | 장비 아이콘 · 보조무기(칼집) | ✅ | 〃 |
| 420 | 모듈 아이콘 (칩) | ✅ | 2026-12-03 모듈 소켓. 갈래 색으로 물들이고 부위 아이콘을 배지로 |
| 421 | 던전 카드 그림 · 네온 뒷골목 | ✅ | banner 템플릿, 정비소 던전 탭 카드 위쪽 |
| 422 | 던전 카드 그림 · 고층 옥상 결투장 | ✅ | 〃 |
| 431 | fx_enemy_slam · 적 내려찍기 착탄 (땅이 깨지며 충격파) | ✅ | effect 템플릿, 원·연속 내려찍기·폭주 일격 판정, 일반 합성(어두운 파편이 보이게) |
| 432 | fx_enemy_lunge · 보스 돌진 베기 검풍 | ✅ | 〃, 돌진 베기 직선 판정 |
| 433 | fx_enemy_spin · 보스 회전 베기 고리 | ✅ | 〃, 고리 판정 |
| 434 | fx_enemy_swing · 잡몹 휘두르기 부채꼴 | ✅ | 〃, 부채꼴 판정 |
| 435 | fx_enemy_shot · 잡몹 사격 탄환 | ✅ | 〃, 직선 판정 |
| 1401 | fx_hit_spark · 타격 불꽃 (공격 방향) | ✅ | 타격감, 맞은 자리에서 공격 방향으로 |
| 1402 | fx_hit_ring · 타격 작은 충격파 | ✅ | 〃 |
| 1001 | enemy_swarm_operator_idle_walk_down | ✅ | 결투 보스 |
| 1002 | enemy_swarm_operator_idle_walk_up | ✅ | 결투 보스 |
| 1003 | enemy_swarm_operator_idle_walk_right | ✅ | 결투 보스 |
| 1004 | enemy_swarm_operator_attack_down | ✅ | 결투 보스 |
| 1005 | enemy_swarm_operator_attack_up | ✅ | 결투 보스 |
| 1006 | enemy_swarm_operator_attack_right | ✅ | 결투 보스 |
| 1007 | enemy_swarm_operator_idle_walk_down_right | ✅ | 결투 보스 |
| 1008 | enemy_swarm_operator_idle_walk_up_right | ✅ | 결투 보스 |
| 1011 | enemy_heavy_crusher_idle_walk_down | ✅ | 결투 보스 |
| 1012 | enemy_heavy_crusher_idle_walk_up | ✅ | 결투 보스 |
| 1013 | enemy_heavy_crusher_idle_walk_right | ✅ | 결투 보스 |
| 1014 | enemy_heavy_crusher_attack_down | ✅ | 결투 보스 |
| 1015 | enemy_heavy_crusher_attack_up | ✅ | 결투 보스 |
| 1016 | enemy_heavy_crusher_attack_right | ✅ | 결투 보스 |
| 1017 | enemy_heavy_crusher_idle_walk_down_right | ✅ | 결투 보스 |
| 1018 | enemy_heavy_crusher_idle_walk_up_right | ✅ | 결투 보스 |
| 1021 | enemy_twin_shadow_idle_walk_down | ✅ | 결투 보스 |
| 1022 | enemy_twin_shadow_idle_walk_up | ✅ | 결투 보스 |
| 1023 | enemy_twin_shadow_idle_walk_right | ✅ | 결투 보스 |
| 1024 | enemy_twin_shadow_attack_down | ✅ | 결투 보스 |
| 1025 | enemy_twin_shadow_attack_up | ✅ | 결투 보스 |
| 1026 | enemy_twin_shadow_attack_right | ✅ | 결투 보스 |
| 1027 | enemy_twin_shadow_idle_walk_down_right | ✅ | 결투 보스 |
| 1028 | enemy_twin_shadow_idle_walk_up_right | ✅ | 결투 보스 |
| 1031 | enemy_railgun_sniper_idle_walk_down | ✅ | 결투 보스 |
| 1032 | enemy_railgun_sniper_idle_walk_up | ✅ | 결투 보스 |
| 1033 | enemy_railgun_sniper_idle_walk_right | ✅ | 결투 보스 |
| 1034 | enemy_railgun_sniper_attack_down | ✅ | 결투 보스 |
| 1035 | enemy_railgun_sniper_attack_up | ✅ | 결투 보스 |
| 1036 | enemy_railgun_sniper_attack_right | ✅ | 결투 보스 |
| 1037 | enemy_railgun_sniper_idle_walk_down_right | ✅ | 결투 보스 |
| 1038 | enemy_railgun_sniper_idle_walk_up_right | ✅ | 결투 보스 |
| 1041 | enemy_plasma_priest_idle_walk_down | ✅ | 결투 보스 |
| 1042 | enemy_plasma_priest_idle_walk_up | ✅ | 결투 보스 |
| 1043 | enemy_plasma_priest_idle_walk_right | ✅ | 결투 보스 |
| 1044 | enemy_plasma_priest_attack_down | ✅ | 결투 보스 |
| 1045 | enemy_plasma_priest_attack_up | ✅ | 결투 보스 |
| 1046 | enemy_plasma_priest_attack_right | ✅ | 결투 보스 |
| 1047 | enemy_plasma_priest_idle_walk_down_right | ✅ | 결투 보스 |
| 1048 | enemy_plasma_priest_idle_walk_up_right | ✅ | 결투 보스 |
| 1051 | enemy_titan_walker_idle_walk_down | ✅ | 결투 보스 |
| 1052 | enemy_titan_walker_idle_walk_up | ✅ | 결투 보스 |
| 1053 | enemy_titan_walker_idle_walk_right | ✅ | 결투 보스 |
| 1054 | enemy_titan_walker_attack_down | ✅ | 결투 보스 |
| 1055 | enemy_titan_walker_attack_up | ✅ | 결투 보스 |
| 1056 | enemy_titan_walker_attack_right | ✅ | 결투 보스 |
| 1057 | enemy_titan_walker_idle_walk_down_right | ✅ | 결투 보스 |
| 1058 | enemy_titan_walker_idle_walk_up_right | ✅ | 결투 보스 |
| 1061 | enemy_glitch_queen_idle_walk_down | ✅ | 결투 보스 |
| 1062 | enemy_glitch_queen_idle_walk_up | ✅ | 결투 보스 |
| 1063 | enemy_glitch_queen_idle_walk_right | ✅ | 결투 보스 |
| 1064 | enemy_glitch_queen_attack_down | ✅ | 결투 보스 |
| 1065 | enemy_glitch_queen_attack_up | ✅ | 결투 보스 |
| 1066 | enemy_glitch_queen_attack_right | ✅ | 결투 보스 |
| 1067 | enemy_glitch_queen_idle_walk_down_right | ✅ | 결투 보스 |
| 1068 | enemy_glitch_queen_idle_walk_up_right | ✅ | 결투 보스 |
| 1071 | enemy_neon_shogun_idle_walk_down | ✅ | 결투 보스 |
| 1072 | enemy_neon_shogun_idle_walk_up | ✅ | 결투 보스 |
| 1073 | enemy_neon_shogun_idle_walk_right | ✅ | 결투 보스 |
| 1074 | enemy_neon_shogun_attack_down | ✅ | 결투 보스 |
| 1075 | enemy_neon_shogun_attack_up | ✅ | 결투 보스 |
| 1076 | enemy_neon_shogun_attack_right | ✅ | 결투 보스 |
| 1077 | enemy_neon_shogun_idle_walk_down_right | ✅ | 결투 보스 |
| 1078 | enemy_neon_shogun_idle_walk_up_right | ✅ | 결투 보스 |
| 1081 | enemy_suicide_drone_idle_walk_down | ✅ | 소탕 잡몹·소환물 |
| 1082 | enemy_suicide_drone_idle_walk_up | ✅ | 소탕 잡몹·소환물 |
| 1083 | enemy_suicide_drone_idle_walk_right | ✅ | 소탕 잡몹·소환물 |
| 1084 | enemy_suicide_drone_attack_down | ✅ | 소탕 잡몹·소환물 |
| 1085 | enemy_suicide_drone_attack_up | ✅ | 소탕 잡몹·소환물 |
| 1086 | enemy_suicide_drone_attack_right | ✅ | 소탕 잡몹·소환물 |
| 1087 | enemy_suicide_drone_idle_walk_down_right | ✅ | 소탕 잡몹·소환물 |
| 1088 | enemy_suicide_drone_idle_walk_up_right | ✅ | 소탕 잡몹·소환물 |
| 1091 | enemy_riot_shield_idle_walk_down | ✅ | 소탕 잡몹·소환물 |
| 1092 | enemy_riot_shield_idle_walk_up | ✅ | 소탕 잡몹·소환물 |
| 1093 | enemy_riot_shield_idle_walk_right | ✅ | 소탕 잡몹·소환물 |
| 1094 | enemy_riot_shield_attack_down | ✅ | 소탕 잡몹·소환물 |
| 1095 | enemy_riot_shield_attack_up | ✅ | 소탕 잡몹·소환물 |
| 1096 | enemy_riot_shield_attack_right | ✅ | 소탕 잡몹·소환물 |
| 1097 | enemy_riot_shield_idle_walk_down_right | ✅ | 소탕 잡몹·소환물 |
| 1098 | enemy_riot_shield_idle_walk_up_right | ✅ | 소탕 잡몹·소환물 |
| 1101 | enemy_hound_bot_idle_walk_down | ✅ | 소탕 잡몹·소환물 |
| 1102 | enemy_hound_bot_idle_walk_up | ✅ | 소탕 잡몹·소환물 |
| 1103 | enemy_hound_bot_idle_walk_right | ✅ | 소탕 잡몹·소환물 |
| 1104 | enemy_hound_bot_attack_down | ✅ | 소탕 잡몹·소환물 |
| 1105 | enemy_hound_bot_attack_up | ✅ | 소탕 잡몹·소환물 |
| 1106 | enemy_hound_bot_attack_right | ✅ | 소탕 잡몹·소환물 |
| 1107 | enemy_hound_bot_idle_walk_down_right | ✅ | 소탕 잡몹·소환물 |
| 1108 | enemy_hound_bot_idle_walk_up_right | ✅ | 소탕 잡몹·소환물 |
| 1111 | enemy_molotov_thrower_idle_walk_down | ✅ | 소탕 잡몹·소환물 |
| 1112 | enemy_molotov_thrower_idle_walk_up | ✅ | 소탕 잡몹·소환물 |
| 1113 | enemy_molotov_thrower_idle_walk_right | ✅ | 소탕 잡몹·소환물 |
| 1114 | enemy_molotov_thrower_attack_down | ✅ | 소탕 잡몹·소환물 |
| 1115 | enemy_molotov_thrower_attack_up | ✅ | 소탕 잡몹·소환물 |
| 1116 | enemy_molotov_thrower_attack_right | ✅ | 소탕 잡몹·소환물 |
| 1117 | enemy_molotov_thrower_idle_walk_down_right | ✅ | 소탕 잡몹·소환물 |
| 1118 | enemy_molotov_thrower_idle_walk_up_right | ✅ | 소탕 잡몹·소환물 |
| 1121 | enemy_chain_enforcer_idle_walk_down | ✅ | 소탕 잡몹·소환물 |
| 1122 | enemy_chain_enforcer_idle_walk_up | ✅ | 소탕 잡몹·소환물 |
| 1123 | enemy_chain_enforcer_idle_walk_right | ✅ | 소탕 잡몹·소환물 |
| 1124 | enemy_chain_enforcer_attack_down | ✅ | 소탕 잡몹·소환물 |
| 1125 | enemy_chain_enforcer_attack_up | ✅ | 소탕 잡몹·소환물 |
| 1126 | enemy_chain_enforcer_attack_right | ✅ | 소탕 잡몹·소환물 |
| 1127 | enemy_chain_enforcer_idle_walk_down_right | ✅ | 소탕 잡몹·소환물 |
| 1128 | enemy_chain_enforcer_idle_walk_up_right | ✅ | 소탕 잡몹·소환물 |
| 1131 | enemy_field_medic_idle_walk_down | ✅ | 소탕 잡몹·소환물 |
| 1132 | enemy_field_medic_idle_walk_up | ✅ | 소탕 잡몹·소환물 |
| 1133 | enemy_field_medic_idle_walk_right | ✅ | 소탕 잡몹·소환물 |
| 1134 | enemy_field_medic_attack_down | ✅ | 소탕 잡몹·소환물 |
| 1135 | enemy_field_medic_attack_up | ✅ | 소탕 잡몹·소환물 |
| 1136 | enemy_field_medic_attack_right | ✅ | 소탕 잡몹·소환물 |
| 1137 | enemy_field_medic_idle_walk_down_right | ✅ | 소탕 잡몹·소환물 |
| 1138 | enemy_field_medic_idle_walk_up_right | ✅ | 소탕 잡몹·소환물 |
| 1141 | enemy_cloak_assassin_idle_walk_down | ✅ | 소탕 잡몹·소환물 |
| 1142 | enemy_cloak_assassin_idle_walk_up | ✅ | 소탕 잡몹·소환물 |
| 1143 | enemy_cloak_assassin_idle_walk_right | ✅ | 소탕 잡몹·소환물 |
| 1144 | enemy_cloak_assassin_attack_down | ✅ | 소탕 잡몹·소환물 |
| 1145 | enemy_cloak_assassin_attack_up | ✅ | 소탕 잡몹·소환물 |
| 1146 | enemy_cloak_assassin_attack_right | ✅ | 소탕 잡몹·소환물 |
| 1147 | enemy_cloak_assassin_idle_walk_down_right | ✅ | 소탕 잡몹·소환물 |
| 1148 | enemy_cloak_assassin_idle_walk_up_right | ✅ | 소탕 잡몹·소환물 |
| 1151 | enemy_turret_engineer_idle_walk_down | ✅ | 소탕 잡몹·소환물 |
| 1152 | enemy_turret_engineer_idle_walk_up | ✅ | 소탕 잡몹·소환물 |
| 1153 | enemy_turret_engineer_idle_walk_right | ✅ | 소탕 잡몹·소환물 |
| 1154 | enemy_turret_engineer_attack_down | ✅ | 소탕 잡몹·소환물 |
| 1155 | enemy_turret_engineer_attack_up | ✅ | 소탕 잡몹·소환물 |
| 1156 | enemy_turret_engineer_attack_right | ✅ | 소탕 잡몹·소환물 |
| 1157 | enemy_turret_engineer_idle_walk_down_right | ✅ | 소탕 잡몹·소환물 |
| 1158 | enemy_turret_engineer_idle_walk_up_right | ✅ | 소탕 잡몹·소환물 |
| 1161 | enemy_shock_trooper_idle_walk_down | ✅ | 소탕 잡몹·소환물 |
| 1162 | enemy_shock_trooper_idle_walk_up | ✅ | 소탕 잡몹·소환물 |
| 1163 | enemy_shock_trooper_idle_walk_right | ✅ | 소탕 잡몹·소환물 |
| 1164 | enemy_shock_trooper_attack_down | ✅ | 소탕 잡몹·소환물 |
| 1165 | enemy_shock_trooper_attack_up | ✅ | 소탕 잡몹·소환물 |
| 1166 | enemy_shock_trooper_attack_right | ✅ | 소탕 잡몹·소환물 |
| 1167 | enemy_shock_trooper_idle_walk_down_right | ✅ | 소탕 잡몹·소환물 |
| 1168 | enemy_shock_trooper_idle_walk_up_right | ✅ | 소탕 잡몹·소환물 |
| 1171 | enemy_mortar_gunner_idle_walk_down | ✅ | 소탕 잡몹·소환물 |
| 1172 | enemy_mortar_gunner_idle_walk_up | ✅ | 소탕 잡몹·소환물 |
| 1173 | enemy_mortar_gunner_idle_walk_right | ✅ | 소탕 잡몹·소환물 |
| 1174 | enemy_mortar_gunner_attack_down | ✅ | 소탕 잡몹·소환물 |
| 1175 | enemy_mortar_gunner_attack_up | ✅ | 소탕 잡몹·소환물 |
| 1176 | enemy_mortar_gunner_attack_right | ✅ | 소탕 잡몹·소환물 |
| 1177 | enemy_mortar_gunner_idle_walk_down_right | ✅ | 소탕 잡몹·소환물 |
| 1178 | enemy_mortar_gunner_idle_walk_up_right | ✅ | 소탕 잡몹·소환물 |
| 1181 | enemy_berserker_idle_walk_down | ✅ | 소탕 잡몹·소환물 |
| 1182 | enemy_berserker_idle_walk_up | ✅ | 소탕 잡몹·소환물 |
| 1183 | enemy_berserker_idle_walk_right | ✅ | 소탕 잡몹·소환물 |
| 1184 | enemy_berserker_attack_down | ✅ | 소탕 잡몹·소환물 |
| 1185 | enemy_berserker_attack_up | ✅ | 소탕 잡몹·소환물 |
| 1186 | enemy_berserker_attack_right | ✅ | 소탕 잡몹·소환물 |
| 1187 | enemy_berserker_idle_walk_down_right | ✅ | 소탕 잡몹·소환물 |
| 1188 | enemy_berserker_idle_walk_up_right | ✅ | 소탕 잡몹·소환물 |
| 1191 | enemy_sniper_drone_idle_walk_down | ✅ | 소탕 잡몹·소환물 |
| 1192 | enemy_sniper_drone_idle_walk_up | ✅ | 소탕 잡몹·소환물 |
| 1193 | enemy_sniper_drone_idle_walk_right | ✅ | 소탕 잡몹·소환물 |
| 1194 | enemy_sniper_drone_attack_down | ✅ | 소탕 잡몹·소환물 |
| 1195 | enemy_sniper_drone_attack_up | ✅ | 소탕 잡몹·소환물 |
| 1196 | enemy_sniper_drone_attack_right | ✅ | 소탕 잡몹·소환물 |
| 1197 | enemy_sniper_drone_idle_walk_down_right | ✅ | 소탕 잡몹·소환물 |
| 1198 | enemy_sniper_drone_idle_walk_up_right | ✅ | 소탕 잡몹·소환물 |
| 1201 | enemy_heavy_infantry_idle_walk_down | ✅ | 소탕 잡몹·소환물 |
| 1202 | enemy_heavy_infantry_idle_walk_up | ✅ | 소탕 잡몹·소환물 |
| 1203 | enemy_heavy_infantry_idle_walk_right | ✅ | 소탕 잡몹·소환물 |
| 1204 | enemy_heavy_infantry_attack_down | ✅ | 소탕 잡몹·소환물 |
| 1205 | enemy_heavy_infantry_attack_up | ✅ | 소탕 잡몹·소환물 |
| 1206 | enemy_heavy_infantry_attack_right | ✅ | 소탕 잡몹·소환물 |
| 1207 | enemy_heavy_infantry_idle_walk_down_right | ✅ | 소탕 잡몹·소환물 |
| 1208 | enemy_heavy_infantry_idle_walk_up_right | ✅ | 소탕 잡몹·소환물 |
| 1211 | enemy_command_drone_idle_walk_down | ✅ | 소탕 잡몹·소환물 |
| 1212 | enemy_command_drone_idle_walk_up | ✅ | 소탕 잡몹·소환물 |
| 1213 | enemy_command_drone_idle_walk_right | ✅ | 소탕 잡몹·소환물 |
| 1214 | enemy_command_drone_attack_down | ✅ | 소탕 잡몹·소환물 |
| 1215 | enemy_command_drone_attack_up | ✅ | 소탕 잡몹·소환물 |
| 1216 | enemy_command_drone_attack_right | ✅ | 소탕 잡몹·소환물 |
| 1217 | enemy_command_drone_idle_walk_down_right | ✅ | 소탕 잡몹·소환물 |
| 1218 | enemy_command_drone_idle_walk_up_right | ✅ | 소탕 잡몹·소환물 |
| 1221 | enemy_neon_ninja_idle_walk_down | ✅ | 소탕 잡몹·소환물 |
| 1222 | enemy_neon_ninja_idle_walk_up | ✅ | 소탕 잡몹·소환물 |
| 1223 | enemy_neon_ninja_idle_walk_right | ✅ | 소탕 잡몹·소환물 |
| 1224 | enemy_neon_ninja_attack_down | ✅ | 소탕 잡몹·소환물 |
| 1225 | enemy_neon_ninja_attack_up | ✅ | 소탕 잡몹·소환물 |
| 1226 | enemy_neon_ninja_attack_right | ✅ | 소탕 잡몹·소환물 |
| 1227 | enemy_neon_ninja_idle_walk_down_right | ✅ | 소탕 잡몹·소환물 |
| 1228 | enemy_neon_ninja_idle_walk_up_right | ✅ | 소탕 잡몹·소환물 |
| 1231 | enemy_mini_mech_idle_walk_down | ✅ | 소탕 잡몹·소환물 |
| 1232 | enemy_mini_mech_idle_walk_up | ✅ | 소탕 잡몹·소환물 |
| 1233 | enemy_mini_mech_idle_walk_right | ✅ | 소탕 잡몹·소환물 |
| 1234 | enemy_mini_mech_attack_down | ✅ | 소탕 잡몹·소환물 |
| 1235 | enemy_mini_mech_attack_up | ✅ | 소탕 잡몹·소환물 |
| 1236 | enemy_mini_mech_attack_right | ✅ | 소탕 잡몹·소환물 |
| 1237 | enemy_mini_mech_idle_walk_down_right | ✅ | 소탕 잡몹·소환물 |
| 1238 | enemy_mini_mech_idle_walk_up_right | ✅ | 소탕 잡몹·소환물 |
| 1250 | enemy_turret_idle_walk_down | ✅ | 소탕 잡몹·소환물 |
| 1251 | enemy_turret_idle_walk_up | ✅ | 소탕 잡몹·소환물 |
| 1252 | enemy_turret_idle_walk_right | ✅ | 소탕 잡몹·소환물 |
| 1253 | enemy_turret_attack_down | ✅ | 소탕 잡몹·소환물 |
| 1254 | enemy_turret_attack_up | ✅ | 소탕 잡몹·소환물 |
| 1255 | enemy_turret_attack_right | ✅ | 소탕 잡몹·소환물 |
| 1261 | enemy_root_aegis_idle_walk_down | ✅ | 최종 방화벽 아이기스 |
| 1262 | enemy_root_aegis_idle_walk_up | ✅ | 최종 방화벽 아이기스 |
| 1263 | enemy_root_aegis_idle_walk_right | ✅ | 최종 방화벽 아이기스 |
| 1264 | enemy_root_aegis_attack_down | ✅ | 최종 방화벽 아이기스 |
| 1265 | enemy_root_aegis_attack_up | ✅ | 최종 방화벽 아이기스 |
| 1266 | enemy_root_aegis_attack_right | ✅ | 최종 방화벽 아이기스 |
| 1267 | enemy_root_aegis_idle_walk_down_right | ✅ | 최종 방화벽 아이기스 |
| 1268 | enemy_root_aegis_idle_walk_up_right | ✅ | 최종 방화벽 아이기스 |
| 1271 | enemy_firewall_node_idle_walk_down | ✅ | 최종 방화벽 감시 노드 |
| 1272 | enemy_firewall_node_idle_walk_up | ✅ | 최종 방화벽 감시 노드 |
| 1273 | enemy_firewall_node_idle_walk_right | ✅ | 최종 방화벽 감시 노드 |
| 1274 | enemy_firewall_node_attack_down | ✅ | 최종 방화벽 감시 노드 |
| 1275 | enemy_firewall_node_attack_up | ✅ | 최종 방화벽 감시 노드 |
| 1276 | enemy_firewall_node_attack_right | ✅ | 최종 방화벽 감시 노드 |
| 1281 | enemy_kernel_cerberus_idle_walk_down | ✅ | 커널 게이트 케르베로스 |
| 1282 | enemy_kernel_cerberus_idle_walk_up | ✅ | 커널 게이트 케르베로스 |
| 1283 | enemy_kernel_cerberus_idle_walk_right | ✅ | 커널 게이트 케르베로스 |
| 1284 | enemy_kernel_cerberus_attack_down | ✅ | 커널 게이트 케르베로스 |
| 1285 | enemy_kernel_cerberus_attack_up | ✅ | 커널 게이트 케르베로스 |
| 1286 | enemy_kernel_cerberus_attack_right | ✅ | 커널 게이트 케르베로스 |
| 1287 | enemy_kernel_cerberus_idle_walk_down_right | ✅ | 커널 게이트 케르베로스 |
| 1288 | enemy_kernel_cerberus_idle_walk_up_right | ✅ | 커널 게이트 케르베로스 |
| 1301 | fx_enemy_laser | ✅ | 적 공격 이펙트 |
| 1302 | fx_enemy_missile | ✅ | 적 공격 이펙트 |
| 1303 | fx_enemy_lightning | ✅ | 적 공격 이펙트 |
| 1304 | fx_enemy_flames | ✅ | 적 공격 이펙트 |
| 1305 | fx_enemy_mine | ✅ | 적 공격 이펙트 |
| 1306 | fx_enemy_chain | ✅ | 적 공격 이펙트 |
| 1307 | fx_enemy_heal | ✅ | 적 공격 이펙트 |
| 1308 | fx_enemy_buff | ✅ | 적 공격 이펙트 |
| 1309 | fx_enemy_wave | ✅ | 적 공격 이펙트 |
| 1310 | fx_enemy_grid | ✅ | 적 공격 이펙트 |
| 1311 | fx_enemy_vortex | ✅ | 적 공격 이펙트 |
| 1312 | fx_enemy_cleave | ✅ | 적 공격 이펙트 |
| 1313 | fx_enemy_mark | ✅ | 적 공격 이펙트 |
| 1314 | fx_enemy_wire | ✅ | 볼트 위버 전선 |
| 1315 | fx_enemy_sonic | ✅ | 베이스 드로퍼 음파 |
| 1421 | enemy_volt_weaver_idle_walk_down | ✅ | 일반 보스 (2026-12-24) |
| 1422 | enemy_volt_weaver_idle_walk_up | ✅ | 일반 보스 (2026-12-24) |
| 1423 | enemy_volt_weaver_idle_walk_right | ✅ | 일반 보스 (2026-12-24) |
| 1424 | enemy_volt_weaver_attack_down | ✅ | 일반 보스 (2026-12-24) |
| 1425 | enemy_volt_weaver_attack_up | ✅ | 일반 보스 (2026-12-24) |
| 1426 | enemy_volt_weaver_attack_right | ✅ | 일반 보스 (2026-12-24) |
| 1427 | enemy_volt_weaver_idle_walk_down_right | ✅ | 일반 보스 (2026-12-24) |
| 1428 | enemy_volt_weaver_idle_walk_up_right | ✅ | 일반 보스 (2026-12-24) |
| 1441 | enemy_bass_dropper_idle_walk_down | ✅ | 일반 보스 (2026-12-24) |
| 1442 | enemy_bass_dropper_idle_walk_up | ✅ | 일반 보스 (2026-12-24) |
| 1443 | enemy_bass_dropper_idle_walk_right | ✅ | 일반 보스 (2026-12-24) |
| 1444 | enemy_bass_dropper_attack_down | ✅ | 일반 보스 (2026-12-24) |
| 1445 | enemy_bass_dropper_attack_up | ✅ | 일반 보스 (2026-12-24) |
| 1446 | enemy_bass_dropper_attack_right | ✅ | 일반 보스 (2026-12-24) |
| 1447 | enemy_bass_dropper_idle_walk_down_right | ✅ | 일반 보스 (2026-12-24) |
| 1448 | enemy_bass_dropper_idle_walk_up_right | ✅ | 일반 보스 (2026-12-24) |
| 155 | player_roll_down | ✅ | 구르기 (Space) |
| 156 | player_roll_up | ✅ | 구르기 (Space) |
| 157 | player_roll_right | ✅ | 구르기 (Space) |
| 158 | player_roll_down_right | ✅ | 구르기 (Space) |
| 159 | player_roll_up_right | ✅ | 구르기 (Space) |

## 5xx 스킬 (아이콘 32×32, 이펙트 32 또는 64)
스킬마다 아이콘, 기본 이펙트, a 단일화 무기, b 광역화 무기, 방어구 4피스 순서입니다. 스킬 설계는 기획 브리프 3.7.

| 번호 | 스킬 | 에셋 | 상태 | 비고 |
|---|---|---|---|---|
| 501 | 검기 날리기 | 아이콘 | ✅ | Codex 생성. 게임에 입힌 뒤 최종 확인 |
| 502 | 검기 날리기 | 검기 투사체 | ✅ | Codex 생성. 게임에 입힌 뒤 최종 확인 |
| 503 | 검기 날리기 | a 집속 검기 | ✅ | Codex 생성. 게임에 입힌 뒤 최종 확인 |
| 504 | 검기 날리기 | b 분열 검기 | ✅ | Codex 생성. 게임에 입힌 뒤 최종 확인 |
| 505 | 검기 날리기 | 4피스 회귀 잔상 | ✅ | Codex 생성. 게임에 입힌 뒤 최종 확인 |
| 511 | 회오리 베기 | 아이콘 | ✅ | Codex 생성. 게임에 입힌 뒤 최종 확인 |
| 512 | 회오리 베기 | 회전 고리 | ✅ | Codex 생성. 게임에 입힌 뒤 최종 확인 |
| 513 | 회오리 베기 | a 응축 회오리 | ✅ | Codex 생성. 2026-11-28 a 방향이 윤무 회오리로 바뀌어 지금은 쓰지 않음 (대상 표시는 회오리 이펙트를 작게 재사용) |
| 514 | 회오리 베기 | b 칼바람 장판 | ✅ | Codex 생성. 게임에 입힌 뒤 최종 확인 |
| 515 | 회오리 베기 | 4피스 잔상 분신 | ✅ | Codex 생성. 게임에 입힌 뒤 최종 확인 |
| 521 | 발도 일섬 | 아이콘 | ✅ | Codex 생성. 게임에 입힌 뒤 최종 확인 |
| 522 | 발도 일섬 | 일섬 | ✅ | Codex 생성. 게임에 입힌 뒤 최종 확인 |
| 523 | 발도 일섬 | a 이중 일섬 (X자) | ✅ | Codex 생성. 게임에 입힌 뒤 최종 확인 |
| 524 | 발도 일섬 | b 공간 균열 | ✅ | Codex 생성. 게임에 입힌 뒤 최종 확인 |
| 525 | 발도 일섬 | 4피스 정지 난무 | ✅ | Codex 생성. 게임에 입힌 뒤 최종 확인 |
| 531 | 섬광 돌진 | 아이콘 | ✅ | Codex 생성. 게임에 입힌 뒤 최종 확인 |
| 532 | 섬광 돌진 | 돌진 잔상 | ✅ | Codex 생성. 게임에 입힌 뒤 최종 확인 |
| 533 | 섬광 돌진 | a 추적 돌진 | ✅ | Codex 생성. 게임에 입힌 뒤 최종 확인 |
| 534 | 섬광 돌진 | b 잔광 궤적 | ✅ | Codex 생성. 게임에 입힌 뒤 최종 확인 |
| 535 | 섬광 돌진 | 4피스 협공 분신 | ✅ | Codex 생성. 게임에 입힌 뒤 최종 확인 |
| 541 | 천공 연격 | 아이콘 | ✅ | Codex 생성. 게임에 입힌 뒤 최종 확인 |
| 542 | 천공 연격 | 찌르기 | ✅ | Codex 생성. 게임에 입힌 뒤 최종 확인 |
| 543 | 천공 연격 | a 집중 천공 | ✅ | Codex 생성. 게임에 입힌 뒤 최종 확인 |
| 544 | 천공 연격 | b 관통 연격 | ✅ | Codex 생성. 게임에 입힌 뒤 최종 확인 |
| 545 | 천공 연격 | 4피스 피니시 폭쇄 | ✅ | Codex 생성. 게임에 입힌 뒤 최종 확인 |
| 551 | 부유검 | 아이콘 | ✅ | Codex 생성. 게임에 입힌 뒤 최종 확인 |
| 552 | 부유검 | 비검 | ✅ | Codex 생성. 게임에 입힌 뒤 최종 확인 |
| 553 | 부유검 | a 집중 사출 | ✅ | Codex 생성. 2026-11-28 a 방향이 검진 포위로 바뀌어 비검이 대상에 꽂히는 순간의 이펙트로 씀 |
| 554 | 부유검 | b 궤도 확장 | ✅ | Codex 생성. 게임에 입힌 뒤 최종 확인 |
| 555 | 부유검 | 4피스 검우 낙하 | ✅ | Codex 생성. 게임에 입힌 뒤 최종 확인 |
| 591 | 장신구 공용 | 검흔 폭발 | ✅ | Codex 생성. 게임에 입힌 뒤 최종 확인 |
| 506 | 검기 날리기 | a 아이콘 (집속) | ✅ | Codex 생성 (2026-11-28 기본/a/b 이미지 세트). 게임에 적용 |
| 507 | 검기 날리기 | b 아이콘 (유도 분열) | ✅ | Codex 생성 (2026-11-28 기본/a/b 이미지 세트). 게임에 적용 |
| 516 | 회오리 베기 | a 아이콘 (윤무) | ✅ | Codex 생성 (2026-11-28 기본/a/b 이미지 세트). 게임에 적용 |
| 517 | 회오리 베기 | b 아이콘 (칼바람 유도) | ✅ | Codex 생성 (2026-11-28 기본/a/b 이미지 세트). 게임에 적용 |
| 518 | 회오리 베기 | a 윤무 회오리 타격 | ✅ | Codex 생성 (2026-11-28 기본/a/b 이미지 세트). 게임에 적용 |
| 519 | 회오리 베기 | b 칼바람 유도 타격 | ✅ | Codex 생성 (2026-11-28 기본/a/b 이미지 세트). 게임에 적용 |
| 526 | 발도 일섬 | a 아이콘 (이중 일섬) | ✅ | Codex 생성 (2026-11-28 기본/a/b 이미지 세트). 게임에 적용 |
| 527 | 발도 일섬 | b 아이콘 (다중 일섬) | ✅ | Codex 생성 (2026-11-28 기본/a/b 이미지 세트). 게임에 적용 |
| 528 | 발도 일섬 | b 다중 일섬 타격 | ✅ | Codex 생성 (2026-11-28 기본/a/b 이미지 세트). 게임에 적용 |
| 536 | 섬광 돌진 | a 아이콘 (관통 난무) | ✅ | Codex 생성 (2026-11-28 기본/a/b 이미지 세트). 게임에 적용 |
| 537 | 섬광 돌진 | b 아이콘 (연쇄 분신) | ✅ | Codex 생성 (2026-11-28 기본/a/b 이미지 세트). 게임에 적용 |
| 538 | 섬광 돌진 | a 관통 난무 베기 | ✅ | Codex 생성 (2026-11-28 기본/a/b 이미지 세트). 게임에 적용 |
| 539 | 섬광 돌진 | b 연쇄 분신 돌진 | ✅ | Codex 생성 (2026-11-28 기본/a/b 이미지 세트). 2026-11-29 점멸 베기(571)로 교체되어 쓰지 않음 |
| 546 | 천공 연격 | a 아이콘 (집중 천공) | ✅ | Codex 생성 (2026-11-28 기본/a/b 이미지 세트). 게임에 적용 |
| 547 | 천공 연격 | b 아이콘 (산개 연격) | ✅ | Codex 생성 (2026-11-28 기본/a/b 이미지 세트). 게임에 적용 |
| 548 | 천공 연격 | b 산개 연격 꽂힘 | ✅ | Codex 생성 (2026-11-28 기본/a/b 이미지 세트). 게임에 적용 |
| 556 | 부유검 | a 아이콘 (검진 포위) | ✅ | Codex 생성 (2026-11-28 기본/a/b 이미지 세트). 게임에 적용 |
| 557 | 부유검 | b 아이콘 (비검 산개) | ✅ | Codex 생성 (2026-11-28 기본/a/b 이미지 세트). 게임에 적용 |
| 561 | 기본 베기 | 아이콘 | ✅ | Codex 생성 (2026-11-28 기본/a/b 이미지 세트). 2026-11-29 가장자리가 잘려 보여 여백을 두고 다시 생성. 게임에 적용 |
| 562 | 기본 베기 | 베기 | ✅ | Codex 생성 (2026-11-28 기본/a/b 이미지 세트). 게임에 적용 |
| 563 | 기본 베기 | a 연격 | ✅ | Codex 생성 (2026-11-28 기본/a/b 이미지 세트). 게임에 적용 |
| 564 | 기본 베기 | b 검풍 | ✅ | Codex 생성 (2026-11-28 기본/a/b 이미지 세트). 게임에 적용 |
| 565 | 기본 베기 | 캐릭터 휘두르기 궤적 | ✅ | Codex 생성 (2026-11-29 캐릭터 쪽 베기 연출 강화). 게임에 적용 |
| 131 | 천공 연격 | 플레이어 난무 동작 (아래) | ✅ | Codex 생성 (2026-11-29 천공 연격 연출 개편, 환영 칼날 난무). 같은 날 재개편으로 쓰지 않음 (587 시전 연출만 사용) |
| 132 | 천공 연격 | 플레이어 난무 동작 (위) | ✅ | Codex 생성 (2026-11-29 천공 연격 연출 개편, 환영 칼날 난무). 같은 날 재개편으로 쓰지 않음 (587 시전 연출만 사용) |
| 133 | 천공 연격 | 플레이어 난무 동작 (오른쪽) | ✅ | Codex 생성 (2026-11-29 천공 연격 연출 개편, 환영 칼날 난무). 같은 날 재개편으로 쓰지 않음 (587 시전 연출만 사용) |
| 549 | 천공 연격 | 환영 칼날 타격 | ✅ | Codex 생성 (2026-11-29 천공 연격 연출 개편, 환영 칼날 난무). 같은 날 재개편으로 쓰지 않음 (587 시전 연출만 사용) |
| 540 | 천공 연격 | 환영 칼날 마무리 | ✅ | Codex 생성 (2026-11-29 천공 연격 연출 개편, 환영 칼날 난무). 같은 날 재개편으로 쓰지 않음 (587 시전 연출만 사용) |
| 587 | 천공 연격 | 캐릭터 시전 연출 (환영 칼날 난무) | ✅ | Codex 생성 (2026-11-29 천공 연격 연출 개편, 환영 칼날 난무). 둥근 모양이라 596으로 교체되어 쓰지 않음 |
| 588 | 천공 연격 | a 집중 천공 (환영 칼날 수렴) | ✅ | Codex 생성 (2026-11-29 천공 연격 연출 개편, 환영 칼날 난무). 같은 날 재개편으로 쓰지 않음 (587 시전 연출만 사용) |
| 589 | 천공 연격 | 4피스 피니시 (환영 대검 내려베기) | ✅ | Codex 생성 (2026-11-29 천공 연격 연출 개편, 환영 칼날 난무). 같은 날 재개편으로 쓰지 않음 (587 시전 연출만 사용) |
| 592 | 천공 연격 | 베기 선 타격 | ✅ | Codex 생성 (2026-11-29 천공 연격 타격 이펙트 재개편). 게임에 적용 |
| 593 | 천공 연격 | 베기 선 마무리 | ✅ | Codex 생성 (2026-11-29 천공 연격 타격 이펙트 재개편). 게임에 적용 |
| 594 | 천공 연격 | a 집중 천공 (베기 선 수렴) | ✅ | Codex 생성 (2026-11-29 천공 연격 타격 이펙트 재개편). 게임에 적용 |
| 595 | 천공 연격 | 4피스 피니시 (거대한 베기 선) | ✅ | Codex 생성 (2026-11-29 천공 연격 타격 이펙트 재개편). 게임에 적용 |
| 596 | 천공 연격 | 캐릭터 시전 연출 (날카로운 베기 선) | ✅ | Codex 생성 (2026-11-29 둥근 모양(587) 대신 날카로운 느낌으로). 게임에 적용 |
| 581 | 검기 날리기 | 캐릭터 시전 연출 (fx_cast_wave) | ✅ | Codex 생성 (2026-11-29 캐릭터 쪽 연출 강화). 게임에 적용 |
| 582 | 회오리 베기 | 캐릭터 시전 연출 (fx_cast_whirl) | ✅ | Codex 생성 (2026-11-29 캐릭터 쪽 연출 강화). 게임에 적용 |
| 583 | 발도 일섬 | 캐릭터 시전 연출 (fx_cast_iaido) | ✅ | Codex 생성 (2026-11-29 캐릭터 쪽 연출 강화). 게임에 적용 |
| 584 | 섬광 돌진 | 캐릭터 시전 연출 (fx_cast_dash) | ✅ | Codex 생성 (2026-11-29 캐릭터 쪽 연출 강화). 게임에 적용 |
| 585 | 천공 연격 | 캐릭터 시전 연출 (fx_cast_barrage) | ✅ | Codex 생성 (2026-11-29 캐릭터 쪽 연출 강화). 게임에 적용 |
| 586 | 부유검 | 캐릭터 시전 연출 (fx_cast_orbit) | ✅ | Codex 생성 (2026-11-29 캐릭터 쪽 연출 강화). 게임에 적용 |
| 566 | 기본 베기 | a 아이콘 (연격) | ✅ | Codex 생성 (2026-11-28 기본/a/b 이미지 세트). 게임에 적용 |
| 567 | 기본 베기 | b 아이콘 (검풍) | ✅ | Codex 생성 (2026-11-28 기본/a/b 이미지 세트). 게임에 적용 |
| 570 | 섬광 돌진 | a 4피스 치명 일격 | ✅ | Codex 생성 (2026-11-29 섬광 돌진 연출 개편). 게임에 적용 |
| 571 | 섬광 돌진 | b 점멸 베기 | ✅ | Codex 생성 (2026-11-29 섬광 돌진 연출 개편). 게임에 적용 |

## 3xx 환경 (2026-11-29 추가: 소품, 건물 벽, 바닥 장식)

| 번호 | 이름 | 종류 | 상태 | 비고 |
|---|---|---|---|---|
| 311 | env_vending | 소품 | ✅ | Codex 생성. 게임에 적용 |
| 312 | env_sign_pole | 소품 | ✅ | Codex 생성. 게임에 적용 |
| 313 | env_lamp | 소품 | ✅ | Codex 생성. 게임에 적용 |
| 314 | env_crates | 소품 | ✅ | Codex 생성. 게임에 적용 |
| 315 | env_barrier | 소품 | ✅ | Codex 생성. 게임에 적용 |
| 316 | env_generator | 소품 | ✅ | Codex 생성. 게임에 적용 |
| 317 | env_holo | 소품 | ✅ | Codex 생성. 게임에 적용 |
| 318 | env_trash | 소품 | ✅ | Codex 생성. 게임에 적용 |
| 321 | env_wall_a | 건물 벽 | ✅ | Codex 생성. 게임에 적용 |
| 322 | env_wall_b | 건물 벽 | ✅ | Codex 생성. 게임에 적용 |
| 323 | env_wall_c | 건물 벽 | ✅ | Codex 생성. 게임에 적용 |
| 331 | env_decals | 바닥 장식 4종 | ✅ | Codex 생성. 게임에 적용 |

## 8방향 대각선 (2026-11-29 추가)

오른쪽 아래·오른쪽 위 시트. 왼쪽 대각선은 뒤집어 씀. 게임에서 쓰는 동작만 (플레이어 8동작, 적 걷기 3종).

| 번호 | 이름 | 상태 | 비고 |
|---|---|---|---|
| 134 | player_idle_down_right | ✅ | Codex 생성. 게임에 적용 |
| 135 | player_idle_up_right | ✅ | Codex 생성. 게임에 적용 |
| 136 | player_run_down_right | ✅ | Codex 생성. 게임에 적용 |
| 137 | player_run_up_right | ✅ | Codex 생성. 게임에 적용 |
| 138 | player_slash_down_right | ✅ | Codex 생성. 게임에 적용 |
| 139 | player_slash_up_right | ✅ | Codex 생성 (첫 생성이 얼굴이 보여 뒷모습 지시를 넣어 다시 생성). 게임에 적용 |
| 140 | player_cast_down_right | ✅ | Codex 생성. 게임에 적용 |
| 141 | player_cast_up_right | ✅ | Codex 생성. 게임에 적용 |
| 142 | player_spin_down_right | ✅ | Codex 생성. 게임에 적용 |
| 143 | player_spin_up_right | ✅ | Codex 생성 (첫 생성이 얼굴이 보여 뒷모습 지시를 넣어 다시 생성). 게임에 적용 |
| 144 | player_iaido_down_right | ✅ | Codex 생성. 게임에 적용 |
| 145 | player_iaido_up_right | ✅ | Codex 생성. 게임에 적용 |
| 146 | player_dash_down_right | ✅ | Codex 생성. 게임에 적용 |
| 147 | player_dash_up_right | ✅ | Codex 생성. 게임에 적용 |
| 148 | player_summon_down_right | ✅ | Codex 생성. 게임에 적용 |
| 149 | player_summon_up_right | ✅ | Codex 생성. 게임에 적용 |
| 207 | enemy_melee_idle_walk_down_right | ✅ | Codex 생성. 게임에 적용 |
| 208 | enemy_melee_idle_walk_up_right | ✅ | Codex 생성. 게임에 적용 |
| 217 | enemy_ranged_idle_walk_down_right | ✅ | Codex 생성. 게임에 적용 |
| 218 | enemy_ranged_idle_walk_up_right | ✅ | Codex 생성. 게임에 적용 |
| 227 | enemy_boss_idle_walk_down_right | ✅ | Codex 생성. 게임에 적용 |
| 228 | enemy_boss_idle_walk_up_right | ✅ | Codex 생성. 게임에 적용 |

## 6xx 궁극기 (아이콘 32×32, 마무리 이펙트 64×64 6프레임)
궁극기 14종은 무기의 스킬·방향마다 하나이고, 그 외 상황에 쓰는 기본 궁극기(615, 635)가 하나 있습니다 (data/ultimates.json).

| 번호 | 궁극기 | 에셋 | 상태 | 비고 |
|---|---|---|---|---|
| 601 | 천검 일점포 (ult_wave_a) | 아이콘 | ✅ | Codex 생성. 게임에 적용 |
| 602 | 만검 분열진 (ult_wave_b) | 아이콘 | ✅ | Codex 생성. 게임에 적용 |
| 603 | 윤무 극점 (ult_whirl_a) | 아이콘 | ✅ | Codex 생성. 게임에 적용 |
| 604 | 폭풍 회랑 (ult_whirl_b) | 아이콘 | ✅ | Codex 생성. 게임에 적용 |
| 605 | 월광 참월 (ult_iaido_a) | 아이콘 | ✅ | Codex 생성. 게임에 적용 |
| 606 | 천섬 난도 (ult_iaido_b) | 아이콘 | ✅ | Codex 생성. 게임에 적용 |
| 607 | 천공 붕괴 (ult_barrage_a) | 아이콘 | ✅ | Codex 생성. 게임에 적용 |
| 608 | 산개 폭우 (ult_barrage_b) | 아이콘 | ✅ | Codex 생성. 게임에 적용 |
| 609 | 섬광 무한도 (ult_dash_a) | 아이콘 | ✅ | Codex 생성. 게임에 적용 |
| 610 | 연쇄 섬광진 (ult_dash_b) | 아이콘 | ✅ | Codex 생성. 게임에 적용 |
| 611 | 검진 천라 (ult_orbit_a) | 아이콘 | ✅ | Codex 생성. 게임에 적용 |
| 612 | 만천 비검 (ult_orbit_b) | 아이콘 | ✅ | Codex 생성. 게임에 적용 |
| 613 | 무한 일섬 (ult_basic_a) | 아이콘 | ✅ | Codex 생성. 게임에 적용 |
| 614 | 검풍 대난무 (ult_basic_b) | 아이콘 | ✅ | Codex 생성. 게임에 적용 |
| 615 | 네온 발도 (ult_base, 기본 궁극기) | 아이콘 | ✅ | Codex 생성. 게임에 적용 |
| 621 | 천검 일점포 (ult_wave_a) | 마무리 이펙트 | ✅ | Codex 생성. 게임에 적용 |
| 622 | 만검 분열진 (ult_wave_b) | 마무리 이펙트 | ✅ | Codex 생성. 게임에 적용 |
| 623 | 윤무 극점 (ult_whirl_a) | 마무리 이펙트 | ✅ | Codex 생성. 게임에 적용 |
| 624 | 폭풍 회랑 (ult_whirl_b) | 마무리 이펙트 | ✅ | Codex 생성. 게임에 적용 |
| 625 | 월광 참월 (ult_iaido_a) | 마무리 이펙트 | ✅ | Codex 생성. 게임에 적용 |
| 626 | 천섬 난도 (ult_iaido_b) | 마무리 이펙트 | ✅ | Codex 생성. 게임에 적용 |
| 627 | 천공 붕괴 (ult_barrage_a) | 마무리 이펙트 | ✅ | Codex 생성. 게임에 적용 |
| 628 | 산개 폭우 (ult_barrage_b) | 마무리 이펙트 | ✅ | Codex 생성. 게임에 적용 |
| 629 | 섬광 무한도 (ult_dash_a) | 마무리 이펙트 | ✅ | Codex 생성. 게임에 적용 |
| 630 | 연쇄 섬광진 (ult_dash_b) | 마무리 이펙트 | ✅ | Codex 생성. 게임에 적용 |
| 631 | 검진 천라 (ult_orbit_a) | 마무리 이펙트 | ✅ | Codex 생성. 게임에 적용 |
| 632 | 만천 비검 (ult_orbit_b) | 마무리 이펙트 | ✅ | Codex 생성. 게임에 적용 |
| 633 | 무한 일섬 (ult_basic_a) | 마무리 이펙트 | ✅ | Codex 생성. 게임에 적용 |
| 634 | 검풍 대난무 (ult_basic_b) | 마무리 이펙트 | ✅ | Codex 생성. 게임에 적용 |
| 635 | 네온 발도 (ult_base, 기본 궁극기) | 마무리 이펙트 | ✅ | Codex 생성. 게임에 적용 |

## 7xx 세팅별 변형 이펙트 (2026-11-29 추가)

a 세팅(보스)은 붉은 계열, b 세팅(파밍)은 차가운 계열(부유검 a는 금색). 무기를 끼면 그 스킬의 주 이펙트가 이 그림으로 바뀜.

| 번호 | 스킬 | 에셋 | 상태 | 비고 |
|---|---|---|---|---|
| 701 | 검기 날리기 | a 세팅 주 이펙트 (fx_wave_projectile_a) | ✅ | Codex 생성. 게임에 적용 |
| 702 | 검기 날리기 | b 세팅 주 이펙트 (fx_wave_projectile_b) | ✅ | Codex 생성. 게임에 적용 |
| 703 | 회오리 베기 | a 세팅 주 이펙트 (fx_cyclone_spin_a) | ✅ | Codex 생성. 게임에 적용 |
| 704 | 회오리 베기 | b 세팅 주 이펙트 (fx_cyclone_spin_b) | ✅ | Codex 생성. 게임에 적용 |
| 705 | 발도 일섬 | a 세팅 주 이펙트 (fx_iaido_flash_a) | ✅ | Codex 생성. 게임에 적용 |
| 706 | 발도 일섬 | b 세팅 주 이펙트 (fx_iaido_flash_b) | ✅ | Codex 생성. 게임에 적용 |
| 707 | 섬광 돌진 | a 세팅 주 이펙트 (fx_dash_streak_a) | ✅ | Codex 생성. 게임에 적용 |
| 708 | 섬광 돌진 | b 세팅 주 이펙트 (fx_dash_streak_b) | ✅ | Codex 생성. 게임에 적용 |
| 709 | 천공 연격 | a 세팅 주 이펙트 (fx_barrage_cut_a) | ✅ | Codex 생성. 게임에 적용 |
| 710 | 천공 연격 | b 세팅 주 이펙트 (fx_barrage_cut_b) | ✅ | Codex 생성. 게임에 적용 |
| 711 | 부유검 | a 세팅 주 이펙트 (fx_orbit_blade_a) | ✅ | Codex 생성. 게임에 적용 |
| 712 | 부유검 | b 세팅 주 이펙트 (fx_orbit_blade_b) | ✅ | Codex 생성. 게임에 적용 |
| 713 | 기본 베기 | a 세팅 주 이펙트 (fx_basic_slash_a) | ✅ | Codex 생성. 게임에 적용 |
| 714 | 기본 베기 | b 세팅 주 이펙트 (fx_basic_slash_b) | ✅ | Codex 생성. 게임에 적용 |
| 715 | 검기 날리기 | 큰 투사체 (기본) | ✅ | Codex 생성 (2026-11-29 검기·궁극기 리메이크). 게임에 적용 |
| 716 | 검기 날리기 | 큰 투사체 (a 세팅) | ✅ | Codex 생성 (2026-11-29 검기·궁극기 리메이크). 게임에 적용 |
| 717 | 검기 날리기 | 큰 투사체 (b 세팅) | ✅ | Codex 생성 (2026-11-29 검기·궁극기 리메이크). 게임에 적용 |
| 718 | 검기 날리기 | 적중 폭발 | ✅ | Codex 생성 (2026-11-29 검기·궁극기 리메이크). 게임에 적용 |
| 801 | 궁극기 공통 | 차징 기둥 (세팅 색으로 바꿔 씀) | ✅ | Codex 생성 (2026-11-29 검기·궁극기 리메이크). 게임에 적용 |
| 802 | 궁극기 공통 | 충격파 고리 (세팅 색으로 바꿔 씀) | ✅ | Codex 생성 (2026-11-29 검기·궁극기 리메이크). 게임에 적용 |
| 803 | 궁극기 공통 | 빛기둥 (세팅 색으로 바꿔 씀) | ✅ | Codex 생성 (2026-11-29 검기·궁극기 리메이크). 게임에 적용 |
| 804 | 궁극기 버프 (무한 일섬·검풍 대난무) | 버프 휘두르기 (세팅 색으로 바꿔 씀) | ✅ | Codex 생성 (2026-11-30). 버프 동안 평타 휘두르기, 세팅 색(basic_a/b)으로 게임에 적용 |
| 805 | 궁극기 질주 (섬광 무한도·연쇄 섬광진) | 질주 베기 선 (세팅 색으로 바꿔 씀) | ✅ | Codex 생성 (2026-11-30). 질주 궤적, 세팅 색(dash_a/b)으로 게임에 적용 |
