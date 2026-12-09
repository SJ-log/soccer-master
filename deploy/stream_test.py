# N명이 동시에 영상을 받을 때 한 사람당 속도.  python3 stream_test.py <주소> <영상 id> <N> [MB]
# 스마트폰 영상(4K)은 초당 약 20Mb가 필요하다. 사람마다 영상의 다른 곳을 MB만큼 받는다.
import sys, time, threading, urllib.request
B, vid, N = sys.argv[1], sys.argv[2], int(sys.argv[3]); MB = int(sys.argv[4]) if len(sys.argv) > 4 else 40
res = [None] * N
def one(i):
    a = (i * 37 % 30) * 40_000_000; t0 = time.time(); n = 0; first = None
    try:
        r = urllib.request.urlopen(urllib.request.Request(B + '/media/' + vid + '/video.mp4', headers={'Range': 'bytes=%d-%d' % (a, a + MB * 1_000_000 - 1), 'User-Agent': 'Mozilla/5.0'}), timeout=95)
        while True:
            b = r.read(1 << 16)
            if not b: break
            if first is None: first = time.time() - t0
            n += len(b)
        res[i] = (n, time.time() - t0, first, r.status)
    except Exception as e:
        res[i] = (n, time.time() - t0, first, repr(e)[:80])
th = [threading.Thread(target=one, args=(i,)) for i in range(N)]; t0 = time.time()
for x in th: x.start()
for x in th: x.join()
w = time.time() - t0; mb = sorted(r[0] * 8 / 1e6 / r[1] for r in res); ok = sum(1 for r in res if r[0] == MB * 1_000_000)
print('N', N, 'full', ok, 'wall %.1fs' % w, 'total %.0f Mbps' % (sum(r[0] for r in res) * 8 / 1e6 / w))
print('  per stream Mbps: min %.1f  median %.1f  max %.1f' % (mb[0], mb[len(mb) // 2], mb[-1]), ' first byte max %.2fs' % max((r[2] or 99) for r in res))
print('  status', sorted(set(str(r[3]) for r in res)))
