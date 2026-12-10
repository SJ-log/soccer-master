"""FootballMaster 서버: 영상 접수, 처리 상태, 결과 전달, 화면 파일 제공.

실행: uvicorn server.main:app --host 0.0.0.0 --port 8000
"""
import os, re, uuid
from pathlib import Path
from starlette.applications import Starlette
from starlette.concurrency import run_in_threadpool as aside     # 오래 걸리는 계산은 옆 스레드에서(그동안 다른 사람의 요청과 영상 전송이 멈추지 않게)
from starlette.responses import JSONResponse, FileResponse, Response
from starlette.routing import Route, Mount
from starlette.staticfiles import StaticFiles
from . import store
import numpy as np
from .pipeline import run, positions, pitch, package

WEB = Path(__file__).resolve().parent.parent / 'web'
KINDS = ('panorama', 'phone')
EXTS = ('.mp4', '.mov', '.m4v')
MAX_MB = float(os.environ.get('TL_MAX_MB', 2048))
# 여러 사람이 쓰는 서버(배포용). 켜면: 미리 돌린 영상만 받는다(GPU 없음), 올리지 않고 서버에 있는 영상으로 시작할 수 있다,
# 영상 목록은 방문자(쿠키)마다 따로 보인다. TL_DEMO_DIR과 함께 쓴다.
PUBLIC = os.environ.get('TL_PUBLIC') == '1'
COOKIE = 'sm_visitor'
ONLY_SAMPLES = '이 사이트에서는 준비된 영상만 분석할 수 있어요. 처음 화면의 "준비된 영상"에서 골라 주세요.'


class FreshStatic(StaticFiles):
    """화면 파일은 열 때마다 서버에 바뀌었는지 묻게 한다. 이 표시가 없으면 브라우저가 예전 스크립트를 몇 시간씩 그대로 써서,
    새 화면에 옛 스크립트가 붙어 복기 화면이 비어 보였다(12/7)."""
    async def get_response(self, path, scope):
        r = await super().get_response(path, scope); r.headers['Cache-Control'] = 'no-cache'; return r


def err(message: str, status: int = 400):
    return JSONResponse(dict(error=message), status_code=status)


def _summary(video_id: str) -> dict:
    meta = store.read(video_id, 'meta.json')
    from .pipeline.detect import LABELS          # detect는 ultralytics를 함수 안에서만 읽어서 여기서 읽어도 된다
    return dict(meta, job=store.read(video_id, 'job.json', {}), calibrated=store.read(video_id, 'calibration.json') is not None,
                settings=store.read(video_id, 'settings.json'), model_label=LABELS.get(meta['kind']),
                my_players=len((store.read(video_id, 'players.json') or {}).get('players', [])))


def _visitor(request) -> str | None:
    """방문자 번호(쿠키). 여러 사람이 쓰는 서버에서만 쓴다. 없으면 새로 만들어 응답에 실어 보낸다(_keep)."""
    if not PUBLIC:
        return None
    v = request.cookies.get(COOKIE) or ''
    return v if re.fullmatch(r'[a-f0-9]{16}', v) else uuid.uuid4().hex[:16]


def _keep(response, visitor):
    if visitor:
        response.set_cookie(COOKIE, visitor, max_age=30 * 86400, httponly=True, samesite='lax')
    return response


async def list_videos(request):
    who = _visitor(request)
    out = dict(videos=await aside(store.list_videos, who), limits=dict(max_sec=run.MAX_SEC, max_mb=MAX_MB), public=PUBLIC)
    if PUBLIC:
        out['samples'] = run.samples()
    return _keep(JSONResponse(out), who)


async def start_sample(request):
    """서버에 있는 준비된 영상으로 시작한다(올리지 않는다). body: {"name": 폴더 이름}"""
    try:
        name = str((await request.json()).get('name') or '')
    except (ValueError, AttributeError):
        return err('요청 형식이 올바르지 않습니다')
    s = next((x for x in run.samples() if x['name'] == name and x['has_video']), None)
    if s is None:
        return err('준비된 영상을 찾을 수 없습니다', 404)
    who = _visitor(request); src = Path(run.DEMO_DIR) / (name + '.mp4'); video_id, d = store.new_video()
    store.link(src, d / 'source.mp4')
    store.write(video_id, 'meta.json', dict(id=video_id, name=s['label'], kind=s['kind'], source='source.mp4', filename=name + '.mp4', sample=name,
                                           size_mb=round(s['size'] / 1e6, 1), pitch=dict(s['pitch']), owner=who))
    run.start(video_id)
    return _keep(JSONResponse(_summary(video_id), status_code=201), who)


async def upload(request):
    form = await request.form()
    file = form.get('file')
    if file is None or not getattr(file, 'filename', ''):
        return err('영상 파일을 골라 주세요')
    ext = Path(file.filename).suffix.lower()
    if ext not in EXTS:
        return err(f'지원하는 형식은 {", ".join(EXTS)} 입니다')
    kind = form.get('kind') or 'panorama'
    if kind not in KINDS:
        return err('영상 종류가 올바르지 않습니다')
    try:
        length, width = float(form.get('pitch_length') or 105), float(form.get('pitch_width') or 68)
    except ValueError:
        return err('경기장 규격은 숫자로 입력해 주세요')
    if not (20 <= length <= 130 and 15 <= width <= 100):
        return err('경기장 규격이 범위를 벗어났습니다 (길이 20~130m, 폭 15~100m)')
    video_id, d = store.new_video(); size = 0
    with open(d / f'source{ext}', 'wb') as out:
        while chunk := await file.read(1 << 20):
            size += len(chunk)
            if size > MAX_MB * 1e6:
                out.close(); (d / f'source{ext}').unlink(); d.rmdir()
                return err(f'파일이 {MAX_MB:.0f}MB보다 큽니다', 413)
            out.write(chunk)
    name = (form.get('name') or Path(file.filename).stem)[:80]
    meta = dict(id=video_id, name=name, kind=kind, source=f'source{ext}', filename=Path(file.filename).name[:120],
                size_mb=round(size / 1e6, 1), pitch=dict(length=length, width=width))
    who = _visitor(request)
    if PUBLIC:
        s = run.sample_of(file.filename, size)
        if s is None:           # 검출·추적을 돌릴 수 없는 서버다
            (d / f'source{ext}').unlink(); d.rmdir()
            return err(ONLY_SAMPLES)
        meta.update(sample=s['name'], kind=s['kind'], pitch=dict(s['pitch']), owner=who)      # 종류와 경기장 크기는 준비된 값으로
        if s['has_video'] and s['size'] == size:      # 서버에 같은 파일이 있으면 올린 것은 지우고 그것을 가리킨다
            (d / f'source{ext}').unlink(); meta['source'] = 'source.mp4'; store.link(Path(run.DEMO_DIR) / (s['name'] + '.mp4'), d / 'source.mp4')
    store.write(video_id, 'meta.json', meta)
    run.start(video_id)
    return _keep(JSONResponse(_summary(video_id), status_code=201), who)


async def get_video(request):
    try:
        return JSONResponse(_summary(request.path_params['id']))
    except (KeyError, TypeError):
        return err('영상을 찾을 수 없습니다', 404)


async def get_data(request):
    try:
        p = store.video_dir(request.path_params['id']) / 'data.json'
    except KeyError:
        return err('영상을 찾을 수 없습니다', 404)
    if not p.exists():
        return err('아직 처리 결과가 없습니다', 404)
    await aside(run.calibration, request.path_params['id'])       # 예전 방식으로 맞춘 영상이면 여기서 다시 맞춰 결과를 새로 만든다
    t = p.with_name('teams.json')
    if t.exists() and t.stat().st_mtime > p.stat().st_mtime:     # 팀 나누기 결과가 나중에 들어온 영상(12/9 전에 분석한 것)
        await aside(run.rebuild, request.path_params['id'])
    return FileResponse(p, media_type='application/json')


async def media(request):
    try:
        p = store.video_dir(request.path_params['id']) / 'video.mp4'
    except KeyError:
        return err('영상을 찾을 수 없습니다', 404)
    if not p.exists():
        return err('재생용 영상이 아직 없습니다', 404)
    return FileResponse(p, media_type='video/mp4')       # 구간 요청(Range)을 지원해 탐색이 된다


_stills, _still_gate = {}, __import__('threading').BoundedSemaphore(int(os.environ.get('TL_STILL_PARALLEL', '4')))


def _still(path: Path, n: int) -> bytes | None:
    """영상의 n번째 장면을 JPEG로. 같은 파일(준비된 영상은 방문자마다 같은 파일을 가리킨다)의 같은 장면은 한 번만 만든다."""
    st = path.stat(); key = (st.st_dev, st.st_ino, n)
    if key in _stills:
        return _stills[key]
    import cv2
    with _still_gate:
        if key in _stills:
            return _stills[key]
        cap = cv2.VideoCapture(str(path))
        try:
            cap.set(cv2.CAP_PROP_POS_FRAMES, n); ok, img = cap.read()
        finally:
            cap.release()
        if not ok:
            return None
        ok, buf = cv2.imencode('.jpg', img, [cv2.IMWRITE_JPEG_QUALITY, 80])
        if not ok:
            return None
        while len(_stills) >= 24:
            _stills.pop(next(iter(_stills)))
        _stills[key] = buf.tobytes()
        return _stills[key]


async def frame(request):
    """경기장 맞추기 화면이 쓰는 멈춘 장면. 휴대폰(특히 아이폰)은 틀지 않은 영상에서 장면을 꺼내 그리지 못해 서버가 그림으로 준다."""
    try:
        vid = request.path_params['id']; d = store.video_dir(vid); meta = store.read(vid, 'meta.json')
        n = int(request.path_params['n'])
    except (KeyError, ValueError):
        return err('영상을 찾을 수 없습니다', 404)
    p = d / 'video.mp4'
    if not p.exists() or not meta:
        return err('재생용 영상이 아직 없습니다', 404)
    n = max(0, min(n, meta['video']['frames'] - 1))
    jpg = await aside(_still, p, n)
    if jpg is None:
        return err('이 장면을 읽지 못했습니다', 404)
    return Response(jpg, media_type='image/jpeg', headers={'Cache-Control': 'private, max-age=86400'})


def _overlay(calib, meta):
    """맞춘 결과로 경기장 선을 화면 좌표로 옮긴다. 화면 밖으로 멀리 나간 점에서 선을 끊는다."""
    W, H = meta['video']['width'], meta['video']['height']; out = []
    for line in pitch.shapes(meta['pitch']['length'], meta['pitch']['width'], marks=meta['pitch'].get('marks')):
        q = positions.to_image(line, calib); cur = []
        for x, y in q.tolist():
            if x == x and -W < x < 2 * W and -H < y < 2 * H:
                cur.append([round(x, 1), round(y, 1)])
            else:
                if len(cur) > 1:
                    out.append(cur)
                cur = []
        if len(cur) > 1:
            out.append(cur)
    return out


async def get_calibration(request):
    """경기장 맞추기 화면이 필요한 것: 영상 정보, 찍을 수 있는 점과 선, 경기장 그림, 저장된 결과"""
    video_id = request.path_params['id']
    try:
        meta = store.read(video_id, 'meta.json')
    except KeyError:
        meta = None
    if meta is None or 'video' not in meta:
        return err('영상을 찾을 수 없습니다', 404)
    calib = await aside(run.calibration, video_id)
    return JSONResponse(dict(
        name=meta['name'], kind=meta['kind'], default_model='lens' if meta['kind'] == 'panorama' else 'plane', min_points=positions.MIN_POINTS,
        video=dict(meta['video'], url=f'/media/{video_id}/video.mp4'), job=store.read(video_id, 'job.json', {}), **_pitch_info(meta),
        saved=dict(model=calib['model'], points=calib.get('points_raw', []), residual_m=calib['residual_m'], frame=calib.get('frame', 0),
                   overlay=_overlay(calib, meta)) if calib and 'model' in calib else None))


def _pitch_info(meta):
    L, Wd, mk = meta['pitch']['length'], meta['pitch']['width'], meta['pitch'].get('marks')
    return dict(pitch=dict(meta['pitch'], marks=pitch.marks_of(mk)), standard_marks=pitch.STANDARD,
                landmarks=pitch.landmarks(L, Wd, mk), lines=pitch.lines(L, Wd), shapes=pitch.shapes(L, Wd, 2.0, mk))


async def set_pitch(request):
    """경기장 표시 크기를 바꾼다(작은 경기장). body: {"marks": {"circle": 5.8, "pen_depth": 10.1, ...}} (빈 값은 규격).
    점과 선의 목록을 새로 돌려준다. 이미 맞춘 결과는 지운다(점의 경기장 위치가 바뀌므로 다시 맞춰야 한다)."""
    video_id = request.path_params['id']
    try:
        body = await request.json(); meta = store.read(video_id, 'meta.json')
        if meta is None:
            raise KeyError(video_id)
        marks = pitch.marks_of(body.get('marks')); new = None if marks == pitch.STANDARD else marks
        if new != meta['pitch'].get('marks'):
            meta['pitch']['marks'] = new; store.write(video_id, 'meta.json', meta)
            cal = store.video_dir(video_id) / 'calibration.json'
            if cal.exists():
                cal.unlink()
                if run.has_tracks(video_id):
                    await aside(run.rebuild, video_id)
    except KeyError:
        return err('영상을 찾을 수 없습니다', 404)
    except (ValueError, TypeError, AttributeError) as e:
        return err(str(e) or '표시 크기가 올바르지 않습니다')
    return JSONResponse(_pitch_info(meta))


async def start_analysis(request):
    """분석 시작. body: {"start_sec": 0, "end_sec": 240, "stabilize": true}"""
    video_id = request.path_params['id']
    try:
        body = await request.json(); meta = store.read(video_id, 'meta.json'); job = store.read(video_id, 'job.json', {})
        if meta is None:
            raise KeyError(video_id)
    except KeyError:
        return err('영상을 찾을 수 없습니다', 404)
    except ValueError:
        return err('요청 형식이 올바르지 않습니다')
    if 'video' not in meta or job.get('state') in ('queued', 'running'):
        return err('영상 준비가 끝나지 않았거나 이미 분석 중입니다', 409)
    dur = meta['video']['frames'] / meta['video']['fps']
    try:
        t0, t1 = float(body.get('start_sec') or 0), float(body.get('end_sec') or dur)
    except (TypeError, ValueError):
        return err('분석 구간은 초 단위 숫자로 보내 주세요')
    t0, t1 = max(0.0, t0), min(dur, t1)
    if t1 - t0 < 5:
        return err('분석 구간은 5초 이상이어야 합니다')
    stab = bool(body.get('stabilize'))
    if stab and store.read(video_id, 'calibration.json') is None:
        return err('화면 흔들림 보정은 경기장을 맞춘 뒤에 쓸 수 있습니다')
    run.start_analysis(video_id, dict(start_sec=round(t0, 2), end_sec=round(t1, 2), stabilize=stab))
    return JSONResponse(_summary(video_id), status_code=202)


async def set_calibration(request):
    """경기장 점을 받아 변환을 맞춘다. save가 false면 저장하지 않고 결과만 돌려준다(찍는 동안 미리 보기).
    body: {"points": [{"img": [x, y], "pitch": [X, Y]} 또는 {"img": [x, y], "line": {"axis": "y", "value": -34}}, ...],
           "model": "plane" | "lens" (생략하면 영상 종류로 정함), "save": true}"""
    video_id = request.path_params['id']
    try:
        body = await request.json(); meta = store.read(video_id, 'meta.json')
        if meta is None:
            raise KeyError(video_id)
        model = body.get('model') or ('lens' if meta['kind'] == 'panorama' else 'plane')       # 파노라마는 렌즈 휨까지 맞춘다
        calib = await aside(positions.fit, body.get('points') or [], model, (meta['video']['width'], meta['video']['height']))
        calib['frame'] = max(0, min(int(body.get('frame') or 0), meta['video']['frames'] - 1))     # 점을 찍은 장면(흔들림 보정의 기준)
        out = dict(model=calib['model'], residual_m=calib['residual_m'], point_errors_m=calib['point_errors_m'], points=calib['points'], line_points=calib['line_points'],
                   overlay=_overlay(calib, meta), saved=False)
        if body.get('save', True):
            calib['points_raw'] = body['points']; store.write(video_id, 'calibration.json', calib); out.update(saved=True)
            if run.has_tracks(video_id):
                out.update(has_positions=(await aside(run.rebuild, video_id))['has_positions'])
    except KeyError:
        return err('영상을 찾을 수 없습니다', 404)
    except (ValueError, TypeError, np.linalg.LinAlgError) as e:
        return err(str(e) or '점의 배치로는 변환을 구할 수 없습니다')
    return JSONResponse(out)


async def get_players(request):
    """저장된 기록 묶음(없으면 빈 목록)"""
    try:
        return JSONResponse(store.read(request.path_params['id'], 'players.json') or dict(players=[]))
    except KeyError:
        return err('영상을 찾을 수 없습니다', 404)


async def set_players(request):
    """사용자가 이은 기록 묶음을 저장하고 지표를 다시 계산한다.
    body: {"players": [{"name": "나", "parts": [{"track": 12, "from": 0, "to": 900}, ...]}]}"""
    video_id = request.path_params['id']
    try:
        body = await request.json(); players = body.get('players')
        if not isinstance(players, list) or len(players) > 50:
            return err('players 목록이 올바르지 않습니다')
        for p in players:
            if not isinstance(p.get('parts'), list) or not all(isinstance(x.get('track'), int) for x in p['parts']):
                return err('각 선수에는 parts(기록 번호와 구간)가 필요합니다')
        store.write(video_id, 'players.json', dict(players=players)); data = await aside(run.rebuild, video_id)
    except KeyError:
        return err('영상을 찾을 수 없습니다', 404)
    except (ValueError, TypeError, AttributeError) as e:
        return err(str(e) or '요청 형식이 올바르지 않습니다')
    return JSONResponse(dict(my_players=sum(1 for p in data['players'] if p['kind'] == 'player')))


NAME_MAX = 12


async def set_name(request):
    """기록 하나에 닉네임을 붙인다(빈 이름이면 지운다). 지표는 그대로라 결과 파일에서 이름만 바꾼다.
    body: {"id": 14, "name": "민수"} -> {"id": 14, "name": "민수", "tag": "기록 #14"}"""
    video_id = request.path_params['id']
    try:
        body = await request.json(); pid = body.get('id'); name = body.get('name', '')
        if not isinstance(pid, int) or isinstance(pid, bool) or not isinstance(name, str):
            return err('id(기록 번호)와 name(이름)이 필요합니다')
        name = ' '.join(name.split())[:NAME_MAX]
        data = store.read(video_id, 'data.json')
        player = next((p for p in (data or {}).get('players', []) if p['id'] == pid), None)
        if player is None:
            return err('그 기록을 찾을 수 없습니다', 404)
        if pid >= package.GROUP_ID0:                 # 이은 기록의 이름은 묶음과 함께 저장돼 있다
            groups = store.read(video_id, 'players.json') or dict(players=[]); i = pid - package.GROUP_ID0
            name = name or f'내 선수 {i + 1}'
            if i < len(groups['players']):
                groups['players'][i]['name'] = name; store.write(video_id, 'players.json', groups)
        else:
            names = store.read(video_id, 'names.json') or {}
            if name:
                names[str(pid)] = name
            else:
                names.pop(str(pid), None)
            store.write(video_id, 'names.json', names); name = name or package.tag_of(pid)
        player['name'] = name; player['tag'] = package.tag_of(pid); store.write(video_id, 'data.json', data)
    except KeyError:
        return err('영상을 찾을 수 없습니다', 404)
    except (ValueError, TypeError, AttributeError) as e:
        return err(str(e) or '요청 형식이 올바르지 않습니다')
    return JSONResponse(dict(id=pid, name=name, tag=player['tag']))


app = Starlette(routes=[
    Route('/api/videos', list_videos, methods=['GET']),
    Route('/api/videos', upload, methods=['POST']),
    Route('/api/samples', start_sample, methods=['POST']),
    Route('/api/videos/{id}', get_video, methods=['GET']),
    Route('/api/videos/{id}/data', get_data, methods=['GET']),
    Route('/api/videos/{id}/calibration', get_calibration, methods=['GET']),
    Route('/api/videos/{id}/calibration', set_calibration, methods=['POST']),
    Route('/api/videos/{id}/pitch', set_pitch, methods=['POST']),
    Route('/api/videos/{id}/start', start_analysis, methods=['POST']),
    Route('/api/videos/{id}/players', get_players, methods=['GET']),
    Route('/api/videos/{id}/players', set_players, methods=['POST']),
    Route('/api/videos/{id}/names', set_name, methods=['POST']),
    Route('/media/{id}/video.mp4', media, methods=['GET']),
    Route('/media/{id}/frame/{n}.jpg', frame, methods=['GET']),
    Mount('/', FreshStatic(directory=WEB, html=True)),
])
