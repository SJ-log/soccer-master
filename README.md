# FootballMaster — 같은 선수, 하나의 기록

아마추어 축구 경기 영상을 올리면 선수를 찾아 따라가고, 선수별 복기 화면과 움직임 리포트를 만들어 주는 웹 서비스.
중앙대학교 소프트웨어학부 캡스톤디자인 6분반 5팀.

## 흐름 (12/5부터, 최종발표 시연 흐름)

1. **영상 고르기** — 고정 카메라 영상(mp4, mov), 10분 이내. 파노라마 / 스마트폰과 경기장 길이·폭을 고른다. 올리면 영상 검사와 재생용 변환만 한다.
2. **경기장 맞추기** — 화면에서 경기장 선의 교차점(과 선 위의 점)을 찍는다. 작은 경기장은 라인 크기(센터서클, 페널티 박스, 골 에어리어)를 넣는다.
   점을 찍은 장면이 화면 흔들림 보정의 기준이 된다. 맞추지 않고 넘어가면 복기(박스·확대 화면)만 된다.
3. **분석 설정** — 분석 구간, 화면 흔들림 보정(스마트폰 기본 켬). 검출 모델은 영상 종류로 정해진다.
4. **분석** — (흔들림 보정) → 선수 검출 → 추적 → 결과 정리. 끝나면 복기 화면으로 넘어간다.
5. **복기 화면** — 선수를 누르면 확대 화면이 따라가고, 미니맵과 리포트(거리, 속도, 고속 달리기, 활동 구역 히트맵)가 열린다. 기록에 닉네임을 붙일 수 있다.
   한 선수의 기록이 여러 조각으로 나뉜 곳은 **기록 잇기**에서 잇고 자른다(선택).

## 실행

```bash
pip install -r requirements.txt
uvicorn server.main:app --host 0.0.0.0 --port 8000
# 브라우저에서 http://localhost:8000
```

검출·추적에는 GPU와 가중치 파일이 필요하다. 가중치는 저장소에 넣지 않으며 `weights/`에 둔다.

| 환경 변수 | 뜻 | 기본값 |
|---|---|---|
| `TL_DATA` | 영상과 결과를 저장할 폴더 | `./data` |
| `TL_WEIGHTS_PANORAMA` | 파노라마 영상용 검출 가중치 | `weights/y11m_tile1280_e30_best.pt` (추가 학습 YOLO11m) |
| `TL_WEIGHTS_PHONE` | 스마트폰 영상용 검출 가중치 | `yolo11m.pt` (학습 전 YOLO11m) |
| `TL_MAX_SEC` | 영상 길이 제한(초) | 600 |
| `TL_MAX_MB` | 파일 크기 제한(MB) | 2048 |
| `TL_DEMO_DIR` | **시연용.** 올린 파일 이름(확장자 뺀 것)과 같은 하위 폴더에 `tracks.txt`(와 `stab.npz`, `teams.json`)가 있으면 검출·추적·보정·팀 나누기 대신 그 결과를 쓴다(`teams.json`이 없으면 팀 나누기만 그 자리에서 돈다) | 없음 |
| `TL_PUBLIC` | **배포용.** `1`이면 여러 사람이 쓰는 서버로 돈다(아래 "배포") | 없음 |
| `TL_STAB_WORKERS` | 화면 흔들림 보정을 나눠 돌릴 프로세스 수 | 코어 수와 8 중 작은 값 |
| `TL_DEV_TRACKS` | **개발용.** 검출·추적을 건너뛰고 이 추적 결과 파일을 쓴다 | 없음 |

최종발표 시연(맥, GPU 없음): Pod에서 미리 돌린 결과를 폴더에 두고 띄운다.

```bash
# demo/128057.mp4          + demo/128057/tracks.txt, teams.json                    (파노라마, 4분, 105×68m)
# demo/img7305_595s.mp4    + demo/img7305_595s/tracks.txt, stab.npz, teams.json    (스마트폰, 9분 55초, 66×40m)
# 올리는 파일의 이름(확장자 뺀 것)이 폴더 이름과 같아야 한다. demo/는 저장소에 넣지 않는다.
TL_DEMO_DIR=./demo uvicorn server.main:app --port 8000
```

### 배포 (여러 사람이 직접 돌려 보는 서버, GPU 없음)

12/9 사용자 결정: 배포한 웹은 미리 돌린 결과를 쓴다. 나눠 준 두 영상만 분석되고 다른 영상은 받지 않는다.

```bash
# demo/ 폴더는 시연용과 같다. 영상 파일(demo/128057.mp4 등)도 서버에 두면 방문자가 올리지 않고 바로 시작할 수 있다.
# demo/<이름>/info.json(없어도 됨): {"label": "스마트폰 영상", "note": "10분", "kind": "phone", "pitch": {"length": 66, "width": 40}}
pip install starlette uvicorn python-multipart numpy scipy opencv-python-headless     # ultralytics는 필요 없다. ffmpeg(ffprobe)는 있어야 한다
TL_PUBLIC=1 TL_DEMO_DIR=./demo uvicorn server.main:app --host 0.0.0.0 --port 8000
```

Runpod에서는 `deploy/start.sh`가 설치와 실행을 한 번에 한다(폴더 `/workspace/sm/app`·`demo`·`data`). `deploy/flow_test.py`는 띄운 서버에서 준비된 영상을 처음부터 결과까지 돌려 본다.
여러 사람이 함께 쓸 때: 서버 프로세스 4개(`WORKERS`), 미리 돌린 결과를 쓰는 분석은 프로세스마다 8개까지 함께(`TL_DEMO_PARALLEL`). `deploy/load_test.py`(N명이 동시에 시작부터 결과까지)와 `deploy/stream_test.py`(N명이 동시에 영상 받기)로 잰다. 수치는 `docs/결정과_남은일.md`의 "배포".
서버 크기: CPU 0.5개·메모리 512MB(GPU 없이 시작한 Pod)에서 128057은 15초에 끝났지만 스마트폰 영상은 메모리가 모자라 Pod이 멈췄다(12/9). vCPU 2개·메모리 4GB 이상을 쓴다.

- 처음 화면에 "준비된 영상으로 해 보기"가 생긴다. 받은 파일을 직접 올려도 되며, 이름을 바꿔도 파일 크기로 알아본다. 종류와 경기장 크기는 `info.json`의 값으로 정해진다.
- 영상 목록은 방문자(쿠키)마다 따로 보인다. 주소를 아는 사람은 남의 영상도 열 수 있다(로그인 없음).
- 영상은 복사하지 않고 같은 파일을 가리킨다(`demo/`와 `data/`가 같은 디스크면 자리를 더 쓰지 않는다). 방문자마다 결과 파일(`data.json`, 수 MB~수십 MB)은 따로 쌓이며, 오래된 것을 지우는 기능은 없다.


GPU가 없는 PC에서 화면만 확인할 때:

```bash
TL_DEV_TRACKS=/경로/tracks_y11s_c2.txt uvicorn server.main:app --port 8000
```

## 검사

```bash
python -m pytest -q                                   # 계산 부분 (GPU 불필요)
node tests/core_stitch.test.cjs                       # 기록 잇기 계산
tests/smoke_e2e.sh <영상.mp4> <추적결과.txt>          # 서버를 띄워 전체 흐름 한 번
```

## 구조

```
server/
  main.py            접수·상태·결과 API, 화면 파일 제공
  store.py           영상별 폴더에 파일로 저장 (DB 없음)
  pipeline/
    probe.py         영상 검사, 재생용 변환
    detect.py        선수 검출 (YOLO11, 원본 해상도)
    track.py         추적(BoT-SORT) + 끊긴 기록 잇기 + 짧은 빈 구간 채우기
    positions.py     화면 좌표 ↔ 경기장 좌표 (평면 변환, 렌즈 휨 추정)
    pitch.py         경기장 선과 찍을 수 있는 점의 목록 (표시 크기를 받을 수 있다)
    stabilize.py     화면 흔들림 보정 (모든 화면을 경기장을 맞춘 장면에 겹쳐 맞춘다)
    metrics.py       거리, 속도, 고속 달리기, 스프린트, 활동 구역
    package.py       화면이 읽는 형식으로 묶기
    run.py           처리 순서와 진행 상태
web/                 화면 (빌드 과정 없는 HTML·CSS·JS)
tests/
docs/
```

API와 저장 형식은 [docs/API.md](docs/API.md), 정한 것과 남은 일은 [docs/결정과_남은일.md](docs/결정과_남은일.md)에 있다.
