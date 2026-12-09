#!/bin/bash
# FootballMaster 배포 서버를 띄운다(GPU 없음, 미리 돌린 결과 사용). README의 "배포" 참고.
# 폴더: $SM/app(이 저장소), $SM/demo(준비된 영상과 결과), $SM/data(방문자별 결과). demo와 data는 같은 디스크에 둔다.
# Runpod: bash /workspace/sm/app/deploy/start.sh  →  https://<pod id>-8000.proxy.runpod.net  (Pod의 HTTP 포트에 8000이 있어야 한다)
# Pod을 껐다 켜면 설치한 패키지가 사라지므로 이 파일을 다시 실행한다.
export SM=${SM:-/workspace/sm} PORT=${PORT:-8000} WORKERS=${WORKERS:-4}      # 서버 프로세스 수(여러 사람이 함께 쓸 때 서로 기다리지 않게)
# 계산 스레드는 프로세스마다 1개로 둔다. Pod은 코어 수가 실제보다 크게 보여, 그대로 두면 스레드가 너무 많이 떠서 여러 명이 맞출 때 수십 배 느려진다.
cd "$SM/app" || exit 1
python3 -c "import cv2, scipy, starlette, uvicorn, multipart" 2>/dev/null || pip install -q starlette uvicorn python-multipart numpy scipy opencv-python-headless
if [ -z "$SM_PULLED" ]; then      # 새 코드를 받은 뒤 이 파일을 처음부터 다시 실행한다(받기 전의 내용으로 띄우지 않게)
  git pull -q --ff-only origin demo-flow || echo "코드를 새로 받지 못했습니다(지금 있는 코드로 띄웁니다)"
  SM_PULLED=1 exec bash "$SM/app/deploy/start.sh"
fi
pkill -f "uvicorn server.main:app" 2>/dev/null
for i in $(seq 15); do sleep 1; curl -s -m 2 -o /dev/null "http://127.0.0.1:$PORT/api/videos" || break; done      # 앞의 서버가 다 꺼질 때까지
OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 MKL_NUM_THREADS=1 TL_PUBLIC=1 TL_DEMO_DIR="$SM/demo" TL_DATA="$SM/data" setsid nohup python3 -m uvicorn server.main:app --host 0.0.0.0 --port "$PORT" --workers "$WORKERS" --log-level warning >> "$SM/server.log" 2>&1 < /dev/null &
for i in $(seq 20); do sleep 1; code=$(curl -s -m 3 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/api/videos"); [ "$code" = 200 ] && break; done
echo "서버 응답: $code"
