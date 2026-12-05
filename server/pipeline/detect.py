"""선수 검출. GPU와 ultralytics가 필요하다(11/19 실험의 st2_cache_det.py와 같은 방식)."""
import os
from pathlib import Path
import numpy as np

# 영상 종류별 가중치(12/5 YOLO11s -> YOLO11m).
# 파노라마: SoccerTrack v2로 추가 학습한 YOLO11m. 스마트폰: 학습 전(COCO) YOLO11m.
# 추가 학습 모델은 IMG_7305에서 어두운 옷 팀을 거의 못 잡았다(화면당 8.5명, 학습 전 모델은 19.9명).
WEIGHTS = {
    'panorama': os.environ.get('TL_WEIGHTS_PANORAMA', 'weights/y11m_tile1280_e30_best.pt'),
    'phone': os.environ.get('TL_WEIGHTS_PHONE', 'yolo11m.pt'),
}
LABELS = {'panorama': '추가 학습 YOLO11m', 'phone': '학습 전 YOLO11m (COCO)'}
CONF = 0.05      # 낮게 저장해 두고 추적 단계에서 기준을 정한다
BATCH = 4


def detect(video: Path, kind: str, on_progress=lambda done, total: None, f_start: int = 0, f_end: int | None = None) -> tuple[np.ndarray, dict]:
    """[f_start, f_end) 프레임을 원본 해상도로 검출한다. 반환: (frame, x1, y1, x2, y2, conf) 배열과 정보."""
    import cv2
    import torch
    from ultralytics import YOLO          # 검출 환경이 없는 곳(개발용 PC)에서는 여기서 오류가 난다
    gpu = torch.cuda.is_available()         # GPU가 없으면 CPU로 돈다(아주 느리다. 동작 확인용)
    weights = WEIGHTS.get(kind, WEIGHTS['phone'])
    model = YOLO(weights)
    cap = cv2.VideoCapture(str(video))
    W, H, total = int(cap.get(3)), int(cap.get(4)), int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    imgsz = int(np.ceil(W / 32) * 32); f_end = total if f_end is None else min(f_end, total)
    if f_start:
        cap.set(cv2.CAP_PROP_POS_FRAMES, f_start)
    rows, buf, f = [], [], f_start

    def flush():
        nonlocal f
        for r in model.predict(buf, imgsz=imgsz, conf=CONF, classes=[0], device=0 if gpu else 'cpu', half=gpu, verbose=False):
            b = r.boxes
            rows.append(np.column_stack([np.full(len(b), f), b.xyxy.cpu().numpy(), b.conf.cpu().numpy()])); f += 1
        buf.clear(); on_progress(f - f_start, f_end - f_start)

    while f + len(buf) < f_end:
        ok, frame = cap.read()
        if not ok:
            break
        buf.append(frame)
        if len(buf) == BATCH:
            flush()
    if buf:
        flush()
    det = np.concatenate(rows).astype(np.float32) if rows else np.zeros((0, 6), np.float32)
    return det, dict(weights=weights, imgsz=imgsz, conf=CONF, frames=f, width=W, height=H, device='gpu' if gpu else 'cpu')
