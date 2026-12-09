"""경기장 선과, 사용자가 찍을 수 있는 점의 목록. 좌표는 m, 원점은 경기장 중앙, x는 길이 방향.

길이와 폭은 영상마다 받는다. 페널티 박스 같은 라인의 크기도 받을 수 있다(12/5). 주지 않으면 11인제 규격이다.
교내 경기장(66×40m)처럼 작은 경기장은 표시도 작아서(센터서클 반지름 5.8m, 페널티 박스 앞뒤 10.1m), 규격으로 맞추면 평균 4.4m 틀렸다.

표시 크기(marks, m): circle(센터서클 반지름), pen_depth·pen_width(페널티 박스 앞뒤·좌우), goal_depth·goal_width(골 에어리어 앞뒤·좌우).
페널티 스폿 거리와 골대 폭은 따로 받지 않고 규격과 같은 비율로 줄인다(Claude가 정한 값: 재기 어려운 표시라서).
"""
import math

STANDARD = dict(circle=9.15, pen_depth=16.5, pen_width=40.32, goal_depth=5.5, goal_width=18.32)
LIMITS = dict(circle=(1, 15), pen_depth=(2, 25), pen_width=(5, 60), goal_depth=(1, 10), goal_width=(2, 30))
SPOT_RATIO, POST_RATIO = 11.0 / 16.5, 7.32 / 18.32       # 페널티 스폿 거리 / 페널티 박스 앞뒤, 골대 폭 / 골 에어리어 좌우


NAMES = dict(circle='센터서클 반지름', pen_depth='페널티 박스 앞뒤', pen_width='페널티 박스 좌우', goal_depth='골 에어리어 앞뒤', goal_width='골 에어리어 좌우')


def marks_of(marks: dict | None) -> dict:
    """빠진 값은 규격으로 채우고, 범위를 벗어나면 ValueError"""
    out = dict(STANDARD)
    for k, v in (marks or {}).items():
        if k not in STANDARD or v is None or v == '':
            continue
        v = float(v); lo, hi = LIMITS[k]
        if not lo <= v <= hi:
            raise ValueError(f'{NAMES[k]}은(는) {lo}~{hi}m 사이로 넣어 주세요')
        out[k] = v
    return out


def _dims(m):
    m = marks_of(m); spot = m['pen_depth'] * SPOT_RATIO
    arc = math.sqrt(m['circle'] ** 2 - (m['pen_depth'] - spot) ** 2) if m['circle'] > m['pen_depth'] - spot else None   # 페널티 아크가 페널티 박스 선과 만나는 곳
    return m['pen_depth'], m['pen_width'] / 2, m['goal_depth'], m['goal_width'] / 2, m['goal_width'] * POST_RATIO / 2, spot, m['circle'], arc


def landmarks(length: float, width: float, marks: dict | None = None) -> list[dict]:
    """선이 만나는 곳: 화면에서 정확한 위치를 알 수 있는 점"""
    PEN_DEPTH, PEN_HALF, GOAL_DEPTH, GOAL_HALF, POST_HALF, SPOT, CIRCLE, ARC_HALF = _dims(marks)
    hl, hw = length / 2, width / 2; out = []
    def add(key, name, x, y, group): out.append(dict(id=key, name=name, pitch=[round(x, 3), round(y, 3)], group=group))
    for sx, side in ((-1, '왼쪽'), (1, '오른쪽')):
        for sy, far in ((-1, '먼 쪽'), (1, '가까운 쪽')):
            k = ('L' if sx < 0 else 'R') + ('F' if sy < 0 else 'N')
            add('corner' + k, f'{side} {far} 코너', sx * hl, sy * hw, 'corner')
            add('penLine' + k, f'{side} 페널티 박스 골라인 쪽 모서리 ({far})', sx * hl, sy * PEN_HALF, 'pen')
            add('penIn' + k, f'{side} 페널티 박스 앞쪽 모서리 ({far})', sx * (hl - PEN_DEPTH), sy * PEN_HALF, 'pen')
            add('goalLine' + k, f'{side} 골 에어리어 골라인 쪽 모서리 ({far})', sx * hl, sy * GOAL_HALF, 'goal')
            add('goalIn' + k, f'{side} 골 에어리어 앞쪽 모서리 ({far})', sx * (hl - GOAL_DEPTH), sy * GOAL_HALF, 'goal')
            add('post' + k, f'{side} 골포스트 ({far})', sx * hl, sy * POST_HALF, 'post')
            if ARC_HALF is not None:
                add('arc' + k, f'{side} 페널티 아크 끝 ({far})', sx * (hl - PEN_DEPTH), sy * ARC_HALF, 'arc')
        add('spot' + ('L' if sx < 0 else 'R'), f'{side} 페널티 스폿', sx * (hl - SPOT), 0, 'spot')
    for sy, far in ((-1, '먼 쪽'), (1, '가까운 쪽')):
        k = 'F' if sy < 0 else 'N'
        add('half' + k, f'하프라인 끝 ({far})', 0, sy * hw, 'half'); add('circle' + k, f'센터서클과 하프라인이 만나는 곳 ({far})', 0, sy * CIRCLE, 'half')
    add('center', '센터 스폿', 0, 0, 'half')
    return out


def lines(length: float, width: float) -> list[dict]:
    """곧은 선: 그 위의 아무 곳이나 찍을 수 있다(어느 선 위인지만 안다). span은 그림에 그릴 범위"""
    hl, hw = length / 2, width / 2
    return [dict(id='touchF', name='먼 쪽 터치라인', axis='y', value=-hw, span=[-hl, hl]), dict(id='touchN', name='가까운 쪽 터치라인', axis='y', value=hw, span=[-hl, hl]),
            dict(id='goalL', name='왼쪽 골라인', axis='x', value=-hl, span=[-hw, hw]), dict(id='goalR', name='오른쪽 골라인', axis='x', value=hl, span=[-hw, hw]),
            dict(id='halfway', name='하프라인', axis='x', value=0.0, span=[-hw, hw])]


def shapes(length: float, width: float, step: float = 1.0, marks: dict | None = None) -> list[list[list[float]]]:
    """경기장 선을 꺾은선으로. 그림을 그리거나, 영상 위에 다시 그려 맞춤 결과를 확인할 때 쓴다."""
    PEN_DEPTH, PEN_HALF, GOAL_DEPTH, GOAL_HALF, _, SPOT, CIRCLE, ARC_HALF = _dims(marks)
    hl, hw = length / 2, width / 2
    def seg(a, b):
        n = max(2, int(math.hypot(b[0] - a[0], b[1] - a[1]) / step) + 1)
        return [[a[0] + (b[0] - a[0]) * i / (n - 1), a[1] + (b[1] - a[1]) * i / (n - 1)] for i in range(n)]
    def rect(x0, x1, y):
        return seg((x0, -y), (x1, -y)) + seg((x1, -y), (x1, y)) + seg((x1, y), (x0, y))
    def arc(cx, cy, r, a0, a1):
        n = max(8, int(abs(a1 - a0) * r / step)); return [[cx + r * math.cos(a0 + (a1 - a0) * i / n), cy + r * math.sin(a0 + (a1 - a0) * i / n)] for i in range(n + 1)]
    out = [seg((-hl, -hw), (hl, -hw)), seg((hl, -hw), (hl, hw)), seg((hl, hw), (-hl, hw)), seg((-hl, hw), (-hl, -hw)), seg((0, -hw), (0, hw)), arc(0, 0, CIRCLE, 0, 2 * math.pi)]
    a = math.acos((PEN_DEPTH - SPOT) / CIRCLE) if ARC_HALF is not None else None
    for s in (-1, 1):
        out += [rect(s * hl, s * (hl - PEN_DEPTH), PEN_HALF), rect(s * hl, s * (hl - GOAL_DEPTH), GOAL_HALF)]
        if a is not None:
            out.append(arc(s * (hl - SPOT), 0, CIRCLE, -a, a) if s < 0 else arc(s * (hl - SPOT), 0, CIRCLE, math.pi - a, math.pi + a))
    return [[[round(x, 2), round(y, 2)] for x, y in line] for line in out]
