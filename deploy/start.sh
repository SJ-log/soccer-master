#!/bin/bash
# soccermaster 배포 서버를 띄운다(GPU 없음, 미리 돌린 결과 사용). README의 "배포" 참고.
# 폴더: $SM/app(이 저장소), $SM/demo(준비된 영상과 결과), $SM/data(방문자별 결과). demo와 data는 같은 디스크에 둔다.
# Runpod: bash /workspace/sm/app/deploy/start.sh  →  https://<pod id>-8000.proxy.runpod.net  (Pod의 HTTP 포트에 8000이 있어야 한다)
# Pod을 껐다 켜면 설치한 패키지가 사라지므로 이 파일을 다시 실행한다.
SM=${SM:-/workspace/sm}; PORT=${PORT:-8000}
cd "$SM/app" || exit 1
python3 -c "import cv2, scipy, starlette, uvicorn, multipart" 2>/dev/null || pip install -q starlette uvicorn python-multipart numpy scipy opencv-python-headless
git pull -q --ff-only origin demo-flow || echo "코드를 새로 받지 못했습니다(지금 있는 코드로 띄웁니다)"
pkill -f "uvicorn server.main:app" 2>/dev/null; sleep 1
TL_PUBLIC=1 TL_DEMO_DIR="$SM/demo" TL_DATA="$SM/data" setsid nohup python3 -m uvicorn server.main:app --host 0.0.0.0 --port "$PORT" --log-level warning >> "$SM/server.log" 2>&1 < /dev/null &
for i in $(seq 20); do sleep 1; code=$(curl -s -m 3 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/api/videos"); [ "$code" = 200 ] && break; done
echo "서버 응답: $code"
