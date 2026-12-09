"""유니폼 색으로 기록을 두 팀으로 나눈다(12/9).

방법
1. 1초에 한 장면씩, 기록마다 박스의 윗몸 부분(가로 가운데 절반, 세로 15~50%)을 잘라 색을 본다.
   다른 박스와 겹친 박스는 건너뛴다(남의 옷이 섞인다).
2. 박스 양옆의 바닥색과 비슷한 픽셀은 버린다. 잔디색을 정해 두지 않는 이유: 연두색 조끼가 잔디로 잘못 지워졌다(폰 영상).
3. 기록마다 색의 중앙값을 구해 비슷한 것끼리 묶고, 가장 큰 두 무리를 두 팀으로 본다.
   나머지(심판, 골키퍼, 벤치)는 팀 없음(-1).

색은 OpenCV의 Lab(8비트)로 다룬다. 밝기(L)는 그늘에 따라 크게 변해서 절반만 반영한다.
한계: 색만 본다. 옷 색이 같은 사람(검은 옷 팀과 검은 옷 코치)은 구분하지 못하고, 잔디와 같은 색 옷은 잡지 못한다.
"""
import cv2
import numpy as np
from scipy.cluster.hierarchy import fcluster, linkage

STEP_SEC = 1.0                       # 색을 보는 간격(초)
TORSO = (0.25, 0.75, 0.15, 0.50)     # 박스 안에서 윗몸으로 보는 범위(x0, x1, y0, y1 비율)
OVERLAP = 0.05                       # 다른 박스와 이보다 많이 겹치면(IoU) 건너뛴다
SIDE = 0.3                           # 바닥색을 보는 양옆 띠의 너비(박스 너비의 비율)
BG_DIST = 18.0                       # 바닥색과 이보다 가까운 픽셀은 버린다
MIN_FILL = 0.3                       # 버리고 남은 픽셀이 이 비율보다 적으면 그 장면은 쓰지 않는다
MIN_SAMPLES = 3                      # 이보다 적게 본 기록은 묶을 때 빼고, 나중에 가까운 팀에 붙인다
L_WEIGHT = 0.5
LINKS = (30, 35, 40, 25, 20, 15, 12)   # 묶는 거리 후보. 앞에서부터 보며 둘째 무리가 충분히 큰 첫 값을 쓴다
MIN_SHARE = 0.25                     # 둘째 팀이 전체에서 차지해야 하는 최소 비율


def _iou(a, b):
    w = min(a[2] + a[4], b[2] + b[4]) - max(a[2], b[2]); h = min(a[3] + a[5], b[3] + b[5]) - max(a[3], b[3])
    return w * h / (a[4] * a[5] + b[4] * b[5] - w * h) if w > 0 and h > 0 else 0.0


def _feat(lab):
    return lab.astype(np.float32) * (L_WEIGHT, 1, 1)


def shirt_color(im, box):
    """한 박스의 옷 색(Lab 중앙값). 볼 수 없으면 None. im: BGR 화면, box: (x, y, w, h)"""
    x, y, w, h = box; H, W = im.shape[:2]
    y0, y1 = max(0, int(y + TORSO[2] * h)), min(H, int(y + TORSO[3] * h))
    x0, x1 = max(0, int(x + TORSO[0] * w)), min(W, int(x + TORSO[1] * w))
    if y1 - y0 < 2 or x1 - x0 < 2:
        return None
    sw = max(2, int(SIDE * w)); xl, xr = int(x), int(x + w)
    side = [im[y0:y1, max(0, xl - sw):max(0, xl)], im[y0:y1, min(W, xr):min(W, xr + sw)]]
    side = [s for s in side if s.size]
    lab = cv2.cvtColor(im[y0:y1, x0:x1], cv2.COLOR_BGR2LAB).reshape(-1, 3)
    if side:
        bg = np.median(np.vstack([cv2.cvtColor(s, cv2.COLOR_BGR2LAB).reshape(-1, 3) for s in side]), axis=0)
        keep = np.linalg.norm(_feat(lab) - _feat(bg), axis=1) > BG_DIST
        if keep.mean() < MIN_FILL:
            return None
        lab = lab[keep]
    return np.median(lab, axis=0)


def sample(video, tracks, fps, progress=None, f0=0, f1=None):
    """영상을 한 번 훑으며 기록별 옷 색을 모은다 -> (n, 5) 배열 [기록, 프레임, L, a, b]"""
    by_frame = {}
    step = max(1, int(round(STEP_SEC * fps)))
    for r in tracks:
        if int(r[0]) % step == 0:
            by_frame.setdefault(int(r[0]), []).append(r)
    cap = cv2.VideoCapture(str(video)); out = []
    last = max(by_frame) if by_frame else -1
    f1 = last + 1 if f1 is None else min(f1, last + 1)
    f = max(0, int(f0))
    if f:
        cap.set(cv2.CAP_PROP_POS_FRAMES, f)
    while f < f1 and cap.grab():        # grab은 화면을 꺼내지 않아 빠르다. 필요한 장면만 retrieve로 꺼낸다
        rows = by_frame.get(f)
        if rows:
            ok, im = cap.retrieve()
            if ok:
                for r in rows:
                    if any(o is not r and _iou(r, o) > OVERLAP for o in rows):
                        continue
                    c = shirt_color(im, r[2:6])
                    if c is not None:
                        out.append([r[1], f, *c])
            if progress:
                progress(f - f0, max(1, f1 - f0))
        f += 1
    cap.release()
    return np.array(out, np.float32).reshape(-1, 5)


def _hex(lab):
    bgr = cv2.cvtColor(np.uint8([[np.clip(np.round(lab), 0, 255)]]), cv2.COLOR_LAB2BGR)[0, 0]
    return '#%02x%02x%02x' % (int(bgr[2]), int(bgr[1]), int(bgr[0]))


PLAIN = {'흰색': '#ffffff', '검은색': '#1e2320', '회색': '#8e9691'}     # 색기가 없는 옷은 화면에서 이 색으로 보여 준다
MIN_CHROMA = 45                      # 색이 있는 옷은 화면에서 알아보기 쉽게 이만큼은 진하게 보여 준다


def color_name(lab):
    """Lab(8비트) -> 색 이름. 밝은 옷은 그늘에서 푸르스름하게 찍혀서, 밝을수록 색기가 더 뚜렷해야 색 이름을 붙인다."""
    L = lab[0] * 100 / 255; a, b = lab[1] - 128, lab[2] - 128; chroma = float(np.hypot(a, b))
    if chroma < (20 if L > 58 else 14):
        return '흰색' if L > 58 else '검은색' if L < 32 else '회색'
    hue = float(np.degrees(np.arctan2(b, a))) % 360
    for limit, name in ((20, '빨간색'), (62, '주황색'), (100, '노란색'), (128, '연두색'), (185, '초록색'), (255, '하늘색'), (310, '파란색'), (345, '보라색'), (361, '빨간색')):
        if hue < limit:
            return name


def shown_color(lab):
    """화면에 보여 줄 색(#rrggbb). 잰 색 그대로가 아니라 알아보기 쉽게 다듬은 색이다."""
    name = color_name(lab)
    if name in PLAIN:
        return PLAIN[name]
    a, b = lab[1] - 128, lab[2] - 128; k = max(1.0, MIN_CHROMA / max(float(np.hypot(a, b)), 1e-6))
    return _hex(np.array([lab[0], 128 + a * k, 128 + b * k]))


def split(samples):
    """sample()의 결과 -> {'teams': [{'name', 'color', 'tracks'}], 'track': {기록 번호(문자열): 0 | 1}}
    두 팀을 찾지 못하면 teams는 빈 목록. track에 없는 기록은 팀 없음."""
    none = dict(teams=[], track={})
    if len(samples) == 0:
        return none
    ids = np.unique(samples[:, 0]).astype(int)
    med = {i: np.median(samples[samples[:, 0] == i, 2:5], axis=0) for i in ids}
    cnt = {i: int((samples[:, 0] == i).sum()) for i in ids}
    main = [i for i in ids if cnt[i] >= MIN_SAMPLES]
    if len(main) < 2:
        return none
    X = _feat(np.array([med[i] for i in main])); w = np.array([cnt[i] for i in main], float)
    Z = linkage(X, 'average'); pick = None
    for th in LINKS:
        lab = fcluster(Z, th, 'distance'); order = sorted(set(lab), key=lambda c: (-w[lab == c].sum(), min(np.array(main)[lab == c])))    # 큰 무리부터. 같으면 번호가 빠른 기록이 있는 쪽
        if len(order) >= 2 and w[lab == order[1]].sum() >= MIN_SHARE * w.sum():
            pick = (th, lab, order[:2]); break
    if pick is None:
        return none
    th, lab, two = pick
    raw = np.array([med[i] for i in main])
    centers = [np.average(raw[lab == c], axis=0, weights=w[lab == c]) for c in two]
    track = {str(i): t for t, c in enumerate(two) for i in np.array(main)[lab == c].tolist()}
    for i in ids:                       # 적게 본 기록은 가까운 팀에. 어느 쪽과도 멀면 팀 없음
        if cnt[i] < MIN_SAMPLES:
            d = [float(np.linalg.norm(_feat(med[i]) - _feat(c))) for c in centers]
            if min(d) <= th:
                track[str(i)] = int(np.argmin(d))
    shown = []                          # 화면에 보여 줄 색: 그늘에서 어둡게 찍힌 장면이 많아, 밝기는 위쪽 1/4 지점을 쓴다
    for t, c in enumerate(two):
        member = np.isin(samples[:, 0], np.array(main)[lab == c])
        shown.append(np.array([np.percentile(samples[member, 2], 75), centers[t][1], centers[t][2]]))
    names = [color_name(c) for c in shown]
    if names[0] == names[1]:
        names = ['A', 'B']
    teams = [dict(name=names[t] + ' 팀', color=shown_color(shown[t]), tracks=sum(1 for v in track.values() if v == t)) for t in (0, 1)]
    return dict(teams=teams, track=track, link=th)
