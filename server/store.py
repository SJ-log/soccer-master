"""영상별 폴더에 파일로 저장한다. DB 없음.

data/videos/<id>/
  source.<확장자>   올린 원본
  video.mp4         브라우저 재생용(원본이 H.264면 원본을 그대로 가리킴)
  meta.json         이름, 영상 종류, 경기장 규격, 영상 정보
  job.json          처리 상태
  dets.npz          검출 결과
  tracks.txt        추적 결과 (frame, id, x, y, w, h)
  teams.json        유니폼 색으로 나눈 팀 (teams: 두 팀의 이름·색, track: 기록 번호 -> 0 | 1)
  calibration.json  사용자가 찍은 경기장 점
  players.json      사용자가 이은 기록 묶음
  data.json         화면에 보내는 결과
"""
import json, os, re, shutil, threading, time, uuid
from pathlib import Path

DATA = Path(os.environ.get('TL_DATA', Path(__file__).resolve().parent.parent / 'data'))
ID_RE = re.compile(r'^[a-z0-9]{8,32}$')


def video_dir(video_id: str) -> Path:
    if not ID_RE.match(video_id):
        raise KeyError(video_id)
    return DATA / 'videos' / video_id


def new_video() -> tuple[str, Path]:
    video_id = time.strftime('%m%d') + uuid.uuid4().hex[:8]
    d = DATA / 'videos' / video_id
    d.mkdir(parents=True)
    return video_id, d


def link(src: Path, dst: Path) -> None:
    """같은 파일을 한 번 더 가리킨다(1.4GB 영상을 복사하면 수십 초가 걸리고 자리도 두 배로 든다).
    디스크가 달라 안 되면 바로가기(symlink), 그것도 안 되면 복사."""
    try:
        os.link(src, dst)
    except OSError:
        try:
            os.symlink(Path(src).resolve(), dst)
        except OSError:
            shutil.copyfile(src, dst)


def read(video_id: str, name: str, default=None):
    p = video_dir(video_id) / name
    if not p.exists():
        return default
    return json.loads(p.read_text(encoding='utf-8'))


def write(video_id: str, name: str, obj) -> None:
    p = video_dir(video_id) / name
    tmp = p.with_suffix(f'{p.suffix}.{os.getpid()}.{threading.get_ident()}.tmp')     # 여러 요청이 같은 파일을 함께 써도 섞이지 않게
    tmp.write_text(json.dumps(obj, ensure_ascii=False, indent=1), encoding='utf-8')
    tmp.replace(p)      # 읽는 쪽이 반쯤 쓰인 파일을 보지 않게 한다


def list_videos(owner: str | None = None) -> list[dict]:
    """owner를 주면 그 방문자가 올린 영상만(여러 사람이 쓰는 서버)"""
    root = DATA / 'videos'
    out = []
    if root.exists():
        for d in sorted(root.iterdir(), reverse=True):
            if d.is_dir() and ID_RE.match(d.name) and (d / 'meta.json').exists():
                meta = read(d.name, 'meta.json')
                if owner is None or meta.get('owner') == owner:
                    out.append(dict(meta, job=read(d.name, 'job.json', {})))
    return out
