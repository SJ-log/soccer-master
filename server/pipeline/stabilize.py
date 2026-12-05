"""화면 흔들림 보정: 손으로 들고 찍은 스마트폰 영상에서 카메라가 조금씩 돌거나 움직인 것을 되돌린다.

모든 화면을 기준 화면(경기장을 맞춘 장면)에 겹쳐 맞추는 평면 변환 G(지금 화면 px -> 기준 화면 px)를 구한다.
경기장 바닥은 평면이라 카메라가 돌든 조금 옮겨지든 평면 변환 하나로 겹친다. 그래서 초록 바닥과 흰 선의 특징점만 쓴다.

12/5 IMG_7305(10분, 4K, 화면이 최대 164px 움직임)에서 경기장 선의 어긋남이 평균 1.53m(최대 8.47m) -> 0.12m(최대 0.60m)였다
(근거: 캡스톤 폴더 03_학습실험/fb_20261203/phone/scripts/fb1203_phone_reg.py와 결과.md 5장. 이 파일은 그 방법을 옮긴 것).
나무·사람처럼 바닥이 아닌 것의 둘레를 빼면 선으로 잰 어긋남이 2.4~7.9px -> 2.1px로 줄었다.

STEP 프레임마다 구하고 사이는 선형으로 잇는다(Claude가 정한 값. 12/5 실험은 매 프레임). 저장: stab.npz (frames, G(n,3,3), ref)
"""
import numpy as np

STEP = 3            # 몇 프레임마다 구하는가
NFEAT = 3000
MIN_MATCH = 30
S = np.diag([0.5, 0.5, 1.0])       # 특징점은 절반 크기 화면에서 찾는다


def _feats(cv2, img):
    small = cv2.resize(img, None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA); hsv = cv2.cvtColor(small, cv2.COLOR_BGR2HSV)
    gw = cv2.inRange(hsv, (30, 40, 40), (90, 255, 255)) | cv2.inRange(hsv, (0, 0, 150), (180, 90, 255))
    notfield = cv2.dilate(255 - cv2.morphologyEx(gw, cv2.MORPH_CLOSE, np.ones((7, 7), np.uint8)), np.ones((25, 25), np.uint8))
    m = cv2.morphologyEx(gw, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8)) & (255 - notfield)
    kp, des = cv2.SIFT_create(NFEAT, contrastThreshold=0.02).detectAndCompute(cv2.cvtColor(small, cv2.COLOR_BGR2GRAY), m)
    return np.array([k.pt for k in kp], np.float32), des


def _work(args):
    """한 일꾼: 영상의 [a, b) 구간에서 step 프레임마다 기준 화면에 겹쳐 맞춘다. 반환: [(frame, G)]"""
    video, ref, a, b, step = args
    import cv2
    cv2.setNumThreads(1)        # 일꾼마다 한 코어만. OpenCV가 코어 수만큼 스레드를 띄우면 서로 밀려 오히려 느려진다(12/5 Pod: 화면당 2.5초)
    cap = cv2.VideoCapture(str(video)); cap.set(cv2.CAP_PROP_POS_FRAMES, ref); ok, img = cap.read()
    if not ok:
        raise ValueError('기준 화면을 읽지 못했습니다')
    rp, rd = _feats(cv2, img); bf = cv2.BFMatcher(cv2.NORM_L2); cap.set(cv2.CAP_PROP_POS_FRAMES, a); out = []
    for f in range(a, b):
        if not cap.grab():
            break
        if (f - a) % step:
            continue
        ok, img = cap.retrieve(); G = np.full((3, 3), np.nan)
        if ok:
            p, d = _feats(cv2, img)
            if d is not None and len(d) > 50:
                m = [x for x, y in bf.knnMatch(d, rd, k=2) if x.distance < 0.75 * y.distance]
                if len(m) >= MIN_MATCH:
                    Gh, _ = cv2.findHomography(p[[x.queryIdx for x in m]], rp[[x.trainIdx for x in m]], cv2.RANSAC, 1.5)
                    if Gh is not None:
                        G = np.linalg.inv(S) @ Gh @ S; G /= G[2, 2]
        out.append((f, G))
    return out


def register(video, ref: int, frames: int, on_progress=lambda done, total: None, step: int = STEP, f_start: int = 0, f_end: int | None = None,
             workers: int | None = None) -> dict:
    """[f_start, f_end) 구간의 화면을 기준 화면(ref)에 겹쳐 맞춘다. 반환: dict(frames, G, ref). 못 맞춘 화면의 G는 NaN.
    여러 프로세스로 나눠 돈다(workers: 기본은 TL_STAB_WORKERS 또는 코어 수와 8 중 작은 값)."""
    import multiprocessing as mp, os
    f_end = frames if f_end is None else min(f_end, frames)
    workers = workers or int(os.environ.get('TL_STAB_WORKERS', 0)) or max(1, min(8, os.cpu_count() or 1))
    size = max(step, -(-(f_end - f_start) // (workers * 6) // step) * step)        # 한 묶음의 프레임 수(step의 배수). 묶음마다 진행 상태를 알린다
    jobs = [(str(video), int(ref), a, min(a + size, f_end), step) for a in range(f_start, f_end, size)]; res = []
    if workers == 1 or len(jobs) == 1:
        for k, job in enumerate(jobs):
            res += _work(job); on_progress(k + 1, len(jobs))
    else:
        with mp.get_context('spawn').Pool(workers) as pool:      # spawn: 서버가 스레드와 GPU를 쓰는 중이라 fork는 위험하다
            for k, r in enumerate(pool.imap(_work, jobs)):
                res += r; on_progress(k + 1, len(jobs))
    res.sort(key=lambda r: r[0])
    return dict(frames=np.array([r[0] for r in res]), G=np.array([r[1] for r in res]).reshape(-1, 3, 3), ref=int(ref))


def per_frame(stab: dict, n: int) -> np.ndarray:
    """구한 화면 사이를 이어 0..n-1 모든 프레임의 G를 만든다. 못 맞춘 화면은 앞뒤 값으로 잇는다(전부 못 맞추면 단위 행렬)."""
    fr, G = np.asarray(stab['frames']), np.asarray(stab['G'], np.float64).reshape(-1, 3, 3)
    ok = np.isfinite(G).all(axis=(1, 2)); fr, G = fr[ok], G[ok]
    if 'ref' in stab:        # 기준 화면 자신은 옮길 것이 없다. 분석 구간 밖에 있어도(구하지 않았어도) 정확히 안다
        r = int(stab['ref']); keep = fr != r; fr, G = np.append(fr[keep], r), np.concatenate([G[keep], np.eye(3)[None]])
        o = np.argsort(fr); fr, G = fr[o], G[o]
    if not len(fr):
        return np.tile(np.eye(3), (n, 1, 1))
    G = G / G[:, 2:3, 2:3]; x = np.arange(n)
    return np.stack([np.interp(x, fr, G[:, i, j]) for i in range(3) for j in range(3)], axis=1).reshape(n, 3, 3)


def to_frame(points: np.ndarray, frames: np.ndarray, Gall: np.ndarray, target: int) -> np.ndarray:
    """points(n,2)는 각 frames의 화면 px. 기준 화면을 거쳐 target 화면(경기장을 맞춘 장면)의 px로 옮긴다."""
    T = np.linalg.inv(Gall[min(max(int(target), 0), len(Gall) - 1)]) @ Gall[np.clip(frames.astype(int), 0, len(Gall) - 1)]
    v = np.einsum('nij,nj->ni', T, np.column_stack([points, np.ones(len(points))]))
    return v[:, :2] / v[:, 2:3]
