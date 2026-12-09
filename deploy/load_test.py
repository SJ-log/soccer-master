# 방문자 N명이 동시에 준비된 영상을 시작 -> 맞추기 -> 분석 -> 결과 받기를 할 때 걸리는 시간.  python3 load_test.py <이름> <점 파일> <N> [주소] [--stabilize]
import sys, json, time, threading, urllib.request, http.cookiejar
args = [a for a in sys.argv[1:] if not a.startswith('--')]
name, points, N = args[0], json.load(open(args[1])), int(args[2]); B = args[3] if len(args) > 3 else 'http://127.0.0.1:8000'
res = [None] * N
def visitor(i):
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
    def call(path, body=None):
        r = urllib.request.Request(B + path, json.dumps(body).encode() if body is not None else None, {'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0'})     # 공개 주소는 기본 이름표(Python-urllib)를 403으로 막는다
        return json.load(op.open(r, timeout=95))
    def wait(vid, target):
        while True:
            j = call('/api/videos/' + vid)['job']
            if j.get('state') == target: return
            if j.get('state') == 'error': raise RuntimeError(j.get('error'))
            time.sleep(1)
    t = {}; t0 = time.time()
    try:
        call('/api/videos'); vid = call('/api/samples', dict(name=name))['id']; wait(vid, 'ready'); t['ready'] = time.time() - t0
        t1 = time.time(); call('/api/videos/' + vid + '/calibration', points); t['calib'] = time.time() - t1
        t1 = time.time(); call('/api/videos/' + vid + '/start', dict(stabilize='--stabilize' in sys.argv)); wait(vid, 'done'); t['analyze'] = time.time() - t1
        t1 = time.time(); d = call('/api/videos/' + vid + '/data'); t['data'] = time.time() - t1; t['total'] = time.time() - t0; t['ok'] = len(d['teams']) == 2
    except Exception as e:
        t['err'] = repr(e)[:120]; t['total'] = time.time() - t0
    res[i] = t
th = [threading.Thread(target=visitor, args=(i,)) for i in range(N)]; t0 = time.time()
for x in th: x.start()
for x in th: x.join()
ok = [r for r in res if r.get('ok')]; print(name, 'N', N, 'ok', len(ok), 'wall %.1fs' % (time.time() - t0))
for k in ('ready', 'calib', 'analyze', 'data', 'total'):
    v = sorted(r[k] for r in ok if k in r)
    if v: print('  %-8s median %.1fs  max %.1fs' % (k, v[len(v) // 2], v[-1]))
print('  errors', [r['err'] for r in res if 'err' in r][:5])
