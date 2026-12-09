"""배포 서버에서 준비된 영상으로 처음부터 결과까지 돌려 본다(방문자가 하는 일을 API로 흉내).

사용: python3 deploy/flow_test.py <준비된 영상 이름> <점 파일.json> [주소] [--stabilize]
점 파일: 경기장 맞추기에 보낼 내용 {"model": "lens" | "plane", "frame": 0, "points": [{"img": [x, y], "pitch": [X, Y]}, ...]}
"""
import sys, json, time, urllib.request, http.cookiejar

args = [a for a in sys.argv[1:] if not a.startswith('--')]
name, points = args[0], json.load(open(args[1])); B = args[2] if len(args) > 2 else 'http://127.0.0.1:8000'
op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))      # 쿠키를 지녀야 방문자 한 명으로 보인다


def call(path, body=None):
    r = urllib.request.Request(B + path, json.dumps(body).encode() if body is not None else None, {'Content-Type': 'application/json'})
    return json.load(op.open(r, timeout=90))


def wait(vid, target, t0):
    last = None
    while True:
        j = call('/api/videos/' + vid)['job']; key = (j.get('state'), j.get('step'))
        if key != last:
            print('  %6.1fs' % (time.time() - t0), key, flush=True); last = key
        if j.get('state') == target:
            return j
        if j.get('state') == 'error':
            print('ERROR', j.get('error'), j.get('trace')); sys.exit(1)
        time.sleep(0.5)


t0 = time.time(); call('/api/videos')
vid = call('/api/samples', dict(name=name))['id']; print('start', vid, flush=True); wait(vid, 'ready', t0)
c = call('/api/videos/' + vid + '/calibration', points); print('calibration', c.get('model'), c.get('residual_m'), c.get('error'), '%.1fs' % (time.time() - t0), flush=True)
call('/api/videos/' + vid + '/start', dict(stabilize='--stabilize' in sys.argv)); wait(vid, 'done', t0)
t1 = time.time(); d = call('/api/videos/' + vid + '/data')
print('data %.1fs' % (time.time() - t1), 'players', len(d['players']), 'teams', [t['name'] for t in d['teams']], {t: sum(1 for p in d['players'] if p['team'] == t) for t in (0, 1, -1)}, 'positions', d['has_positions'])
print('videos seen by this visitor', len(call('/api/videos')['videos']), 'total %.1fs' % (time.time() - t0))
