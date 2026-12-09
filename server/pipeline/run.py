"""한 영상의 처리 과정을 순서대로 실행하고 진행 상태를 job.json에 남긴다.

12/5부터 두 번에 나눠 돈다(시연 흐름: 영상 고르기 -> 경기장 맞추기 -> 설정 -> 분석 -> 복기).
1. prepare: 올리자마자. 영상 검사와 재생용 변환만 하고 state='ready'로 사용자를 기다린다(경기장 맞추기·설정).
2. analyze: 사용자가 '분석 시작'을 누르면. 흔들림 보정 -> 선수 검출 -> 추적 -> 팀 나누기 -> 결과 정리.

시연용(TL_DEMO_DIR): 올린 파일 이름(확장자 뺀 것)과 같은 폴더가 있으면 그 안의 tracks.txt(와 stab.npz, teams.json)를 쓰고 검출·추적·보정(·팀 나누기)을 건너뛴다.
최종발표 시연은 이 방식으로 한다(12/5 사용자 결정. 맥에는 GPU가 없다. 실제 처리는 녹화로 보여 준다).
"""
import json, os, shutil, threading, time, traceback
from pathlib import Path
import numpy as np
from .. import store
from . import probe as PR, package, positions

STEPS = [('probe', '영상 검사'), ('prepare', '재생용 준비'), ('stabilize', '화면 흔들림 보정'), ('detect', '선수 검출'), ('track', '추적'), ('teams', '팀 나누기'), ('package', '결과 정리')]
MAX_SEC = float(os.environ.get('TL_MAX_SEC', 600))        # 영상 길이 제한(초). 10분 이내만 받는다(11/21 사용자 결정)
# 개발용: 검출·추적을 돌릴 수 없는 PC에서 화면을 확인할 때, 미리 만든 추적 결과 파일을 대신 쓴다. 실제 서비스에서는 쓰지 않는다.
DEV_TRACKS = os.environ.get('TL_DEV_TRACKS')
DEMO_DIR = os.environ.get('TL_DEMO_DIR')
_gpu = threading.Lock()                                    # 한 번에 한 영상만 처리
# 미리 돌린 결과를 쓰는 분석은 가벼워서 여러 개를 함께 돌린다(여러 사람이 쓰는 배포 서버에서 줄을 서지 않게)
_light = threading.BoundedSemaphore(int(os.environ.get('TL_DEMO_PARALLEL', 8)))


def _job(video_id, **kw):
    job = store.read(video_id, 'job.json', {}); job.update(kw); store.write(video_id, 'job.json', job); return job


def _step(video_id, key, progress=0.0):
    _job(video_id, state='running', step=key, step_label=dict(STEPS)[key], progress=round(float(progress), 3))


def calibration(video_id: str):
    """저장된 경기장 맞춤 결과(없으면 None). 예전 방식(11/25 전의 lens)으로 저장된 것은 찍어 둔 점으로 다시 맞추고, 화면용 결과도 다시 만든다."""
    calib = store.read(video_id, 'calibration.json')
    if calib is None or positions.is_current(calib):
        return calib
    try:
        meta = store.read(video_id, 'meta.json'); raw = calib.get('points_raw') or []
        calib = dict(positions.fit(raw, calib.get('model') or 'lens', (meta['video']['width'], meta['video']['height'])), points_raw=raw, frame=calib.get('frame', 0))
    except (ValueError, KeyError, TypeError):
        return None                     # 다시 맞출 수 없으면 맞추지 않은 영상으로 본다(경기장 맞추기 화면에서 다시 찍는다)
    store.write(video_id, 'calibration.json', calib)
    if has_tracks(video_id):
        rebuild(video_id)
    return calib


def rebuild(video_id: str) -> dict:
    """추적 결과와 (있다면) 경기장 변환·이은 묶음으로 화면용 결과를 다시 만든다."""
    d = store.video_dir(video_id); meta = store.read(video_id, 'meta.json')
    tracks = np.loadtxt(d / 'tracks.txt', delimiter=',').reshape(-1, 6)
    calib = calibration(video_id); groups = (store.read(video_id, 'players.json') or {}).get('players')
    stab = dict(np.load(d / 'stab.npz')) if (d / 'stab.npz').exists() and (store.read(video_id, 'settings.json') or {}).get('stabilize') else None
    data = package.build(video_id, meta, tracks, calib, groups, stab, store.read(video_id, 'names.json'), store.read(video_id, 'teams.json')); store.write(video_id, 'data.json', data); return data


def has_tracks(video_id: str) -> bool:
    return (store.video_dir(video_id) / 'tracks.txt').exists()


def samples() -> list[dict]:
    """미리 돌린 결과가 있는 영상의 목록. 시연용 폴더의 하위 폴더 가운데 tracks.txt가 있는 것.
    폴더 옆에 같은 이름의 mp4가 있으면 올리지 않고도 그 영상으로 시작할 수 있다(has_video).
    폴더 안의 info.json(없어도 됨): {label, note, kind, pitch: {length, width, marks}, size(영상 파일 크기, 바이트)}"""
    out = []
    for p in sorted(Path(DEMO_DIR).iterdir()) if DEMO_DIR and Path(DEMO_DIR).is_dir() else []:
        if not (p.is_dir() and (p / 'tracks.txt').exists()):
            continue
        try:
            info = json.loads((p / 'info.json').read_text(encoding='utf-8')) if (p / 'info.json').exists() else {}
        except ValueError:
            info = {}
        video = p.parent / (p.name + '.mp4'); has = video.exists()
        out.append(dict(name=p.name, label=info.get('label') or p.name, note=info.get('note') or '', kind=info.get('kind') or 'panorama',
                        pitch=info.get('pitch') or dict(length=105, width=68), size=video.stat().st_size if has else info.get('size'), has_video=has))
    return out


def sample_of(filename: str, size: int | None = None) -> dict | None:
    """올린 파일이 미리 돌린 영상인가: 이름(확장자 뺀 것)이 같거나, 파일 크기(바이트)가 똑같으면 그 영상으로 본다.
    크기도 보는 이유: 받은 파일의 이름을 바꿔 올려도 알아보게 하려고."""
    stem = Path(filename or '').stem; all_ = samples()
    return next((s for s in all_ if s['name'] == stem), None) or next((s for s in all_ if size and s['size'] == size), None)


def demo_dir(meta: dict) -> Path | None:
    """시연용으로 미리 돌린 결과 폴더(없으면 None)"""
    if not DEMO_DIR:
        return None
    p = Path(DEMO_DIR) / (meta.get('sample') or Path(meta.get('filename') or meta['name']).stem)
    return p if (p / 'tracks.txt').exists() else None


def prepare(video_id: str) -> None:
    """올리자마자: 영상 검사와 재생용 변환. 끝나면 state='ready'(경기장 맞추기·설정을 기다림)."""
    d = store.video_dir(video_id); meta = store.read(video_id, 'meta.json'); src = d / meta['source']
    _job(video_id, state='queued', phase='prepare', step=None, progress=0, error=None, started=time.time(), finished=None,
         steps=[dict(key=k, label=v) for k, v in STEPS])
    try:
        _step(video_id, 'probe'); info = PR.probe(src)
        if info['duration'] > MAX_SEC:
            raise ValueError(f"영상이 {info['duration']:.0f}초로 제한({MAX_SEC:.0f}초)보다 깁니다")
        _step(video_id, 'prepare'); play = d / 'video.mp4'
        if PR.browser_playable(info):
            if src.resolve() != play.resolve():
                store.link(src, play)
        else:
            PR.transcode(src, play); info = dict(PR.probe(play), source_codec=info['codec'])
        meta['video'] = info; store.write(video_id, 'meta.json', meta)
        _job(video_id, state='ready', step=None, step_label=None, progress=0, demo=demo_dir(meta) is not None)
    except Exception as e:     # 사용자에게 보여줄 한 줄과, 원인을 찾기 위한 기록을 함께 남긴다
        _job(video_id, state='error', error=str(e) or type(e).__name__, trace=traceback.format_exc()[-2000:], finished=time.time())


def _demo_wait(video_id, key, sec=1.2):
    """시연용: 미리 돌린 결과를 쓸 때도 단계가 보이게 잠깐씩 진행 막대를 채운다."""
    for i in range(1, 5):
        _step(video_id, key, i / 4); time.sleep(sec / 4)


def analyze(video_id: str, settings: dict) -> None:
    """'분석 시작' 뒤: (흔들림 보정) -> 선수 검출 -> 추적 -> 결과 정리.
    settings: {start_sec, end_sec, stabilize}. 구간 밖의 프레임은 검출하지 않는다."""
    d = store.video_dir(video_id); meta = store.read(video_id, 'meta.json'); info = meta['video']; play = d / 'video.mp4'
    store.write(video_id, 'settings.json', settings)
    fps, n = info['fps'], info['frames']
    f0 = max(0, int(round(settings.get('start_sec', 0) * fps))); f1 = min(n, int(round(settings.get('end_sec', n / fps) * fps)))
    _job(video_id, state='queued', phase='analyze', step=None, progress=0, error=None, analyze_started=time.time(), finished=None)
    demo = demo_dir(meta); ready_made = demo is not None and (not settings.get('stabilize') or (demo / 'stab.npz').exists())
    with (_light if ready_made else _gpu):
        try:
            calib = calibration(video_id)
            if settings.get('stabilize'):
                if not calib:
                    raise ValueError('화면 흔들림 보정은 경기장을 맞춘 뒤에 쓸 수 있습니다')
                if demo and (demo / 'stab.npz').exists():
                    _demo_wait(video_id, 'stabilize'); shutil.copyfile(demo / 'stab.npz', d / 'stab.npz')
                else:
                    from . import stabilize as SB
                    _step(video_id, 'stabilize')
                    st = SB.register(play, calib.get('frame', 0), n, lambda done, total: _step(video_id, 'stabilize', done / max(total, 1)), f_start=f0, f_end=f1)
                    np.savez_compressed(d / 'stab.npz', **st)
            if demo:
                _demo_wait(video_id, 'detect'); _demo_wait(video_id, 'track')
                tracks = np.loadtxt(demo / 'tracks.txt', delimiter=',').reshape(-1, 6); _job(video_id, demo=True)
            elif DEV_TRACKS:
                _step(video_id, 'track'); tracks = np.loadtxt(DEV_TRACKS, delimiter=',').reshape(-1, 6); _job(video_id, dev_tracks=True)
            else:
                from . import detect as DT, track as TR
                _step(video_id, 'detect')
                det, dinfo = DT.detect(play, meta['kind'], lambda done, total: _step(video_id, 'detect', done / max(total, 1)), f0, f1)
                np.savez_compressed(d / 'dets.npz', det=det); _job(video_id, detect=dinfo)
                _step(video_id, 'track')
                tracks = TR.track(det, info['width'], info['height'], n, lambda done, total: _step(video_id, 'track', done / max(total, 1)))
            tracks = tracks[(tracks[:, 0] >= f0) & (tracks[:, 0] < f1)]
            np.savetxt(d / 'tracks.txt', tracks, fmt='%d,%d,%.2f,%.2f,%.2f,%.2f')
            _teams(video_id, play, tracks, fps, f0, f1, demo)
            _step(video_id, 'package'); data = rebuild(video_id)
            _job(video_id, state='done', step=None, step_label=None, progress=1, finished=time.time(), tracks=len(data['players']))
        except Exception as e:
            _job(video_id, state='error', error=str(e) or type(e).__name__, trace=traceback.format_exc()[-2000:], finished=time.time())


def _teams(video_id, play, tracks, fps, f0, f1, demo=None) -> None:
    """유니폼 색으로 팀을 나눠 teams.json에 남긴다. 실패해도 분석은 계속한다(팀 없이 보여 준다)."""
    if demo and (demo / 'teams.json').exists():
        _demo_wait(video_id, 'teams'); shutil.copyfile(demo / 'teams.json', store.video_dir(video_id) / 'teams.json'); return
    try:
        from . import teams as TM
        _step(video_id, 'teams')
        samples = TM.sample(play, tracks, fps, lambda done, total: _step(video_id, 'teams', done / max(total, 1)), f0, f1)
        store.write(video_id, 'teams.json', TM.split(samples)); _job(video_id, teams_error=None)
    except Exception as e:
        store.write(video_id, 'teams.json', dict(teams=[], track={})); _job(video_id, teams_error=str(e) or type(e).__name__)


def start(video_id: str) -> None:
    threading.Thread(target=prepare, args=(video_id,), daemon=True).start()


def start_analysis(video_id: str, settings: dict) -> None:
    _job(video_id, state='queued', phase='analyze', progress=0, error=None)
    threading.Thread(target=analyze, args=(video_id, settings), daemon=True).start()
