// FootballMaster — 화면과 분리한 계산 로직 (node로 검사 가능)
(function (root) {
  'use strict';
  const NONE = 32767;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  // 브라우저 시각이 소수점에서 살짝 모자라게 나오는 경우를 허용한다.
  // t0: 영상 파일에서 첫 화면이 나오는 시각(초)
  const frameAt = (time, fps, frames, t0) => clamp(Math.floor((time - (t0 || 0)) * fps + 1e-4), 0, frames - 1);
  const fmtTime = (sec) => { sec = Math.max(0, Math.floor(sec)); return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); };

  function boxAt(p, f) {
    const i = f - p.f0; if (i < 0 || i >= p.n) return null;
    const w = p.box[i * 4 + 2]; if (!w) return null;
    return [p.box[i * 4], p.box[i * 4 + 1], w, p.box[i * 4 + 3]];
  }
  function posAt(p, f) {   // 경기장 좌표(m), 원점은 경기장 중앙
    if (!p.pos) return null;          // 경기장을 아직 맞추지 않은 영상
    const i = f - p.f0; if (i < 0 || i >= p.n) return null;
    const x = p.pos[i * 2]; if (x === NONE) return null;
    return [x / 100, p.pos[i * 2 + 1] / 100];
  }
  function speedAt(p, f, fps) {   // 앞뒤 약 0.5초 사이 이동으로 계산한 속도(m/s)
    const h = Math.round(fps / 2); const a = posAt(p, Math.max(p.f0, f - h)), b = posAt(p, Math.min(p.f0 + p.n - 1, f + h));
    if (!a || !b) return null;
    const dt = (Math.min(p.f0 + p.n - 1, f + h) - Math.max(p.f0, f - h)) / fps;
    return dt > 0 ? Math.hypot(b[0] - a[0], b[1] - a[1]) / dt : null;
  }
  function pickBox(players, f, vx, vy, reach) {   // 영상 좌표에서 가장 가까운 박스
    let best = null, bd = Infinity;
    for (const p of players) {
      const b = boxAt(p, f); if (!b) continue;
      const dx = Math.max(b[0] - vx, 0, vx - (b[0] + b[2])), dy = Math.max(b[1] - vy, 0, vy - (b[1] + b[3])), d = Math.hypot(dx, dy);
      if (d < bd) { bd = d; best = p.id; }
    }
    return bd <= reach ? best : null;
  }
  function pickDot(players, f, x, y, reach) {     // 경기장 좌표에서 가장 가까운 선수
    let best = null, bd = Infinity;
    for (const p of players) { const q = posAt(p, f); if (!q) continue; const d = Math.hypot(q[0] - x, q[1] - y); if (d < bd) { bd = d; best = p.id; } }
    return bd <= reach ? best : null;
  }
  function halves(p) {   // 관측 구간을 앞뒤 절반으로 나눈 이동 거리(m). 1초 평균 속도의 합.
    const v = p.speed_1hz.map(x => x || 0), h = Math.floor(v.length / 2);
    return [v.slice(0, h).reduce((a, b) => a + b, 0), v.slice(h).reduce((a, b) => a + b, 0)];
  }
  // 수치에 근거한 한 줄 조언. 그 선수 자신의 수치만 본다(다른 기록과 비교하지 않는다. 11/25 결정). 가장 두드러진 것 하나만 말한다.
  // frame: 근거 장면으로 이동할 프레임(없으면 null)
  function advice(sel, fps) {
    const [h1, h2] = halves(sel);
    const run = sel.fast_runs.length ? sel.fast_runs.reduce((a, b) => (b.avg > a.avg ? b : a)) : null;
    const zmax = Math.max(...sel.zone_share.flat());
    if (sel.observed_sec < 30) return { text: '기록이 ' + Math.round(sel.observed_sec) + '초로 짧아서 조언을 만들지 않았어요.', frame: null };
    if (h1 > 0 && h2 < 0.85 * h1) return { text: '뒤 절반의 이동 거리가 앞 절반보다 ' + Math.round((1 - h2 / h1) * 100) + '% 적었어요. 후반 활동량을 살펴보세요.', frame: sel.speed_f0 + Math.floor(sel.speed_1hz.length / 2) * Math.round(fps) };
    if (zmax >= 0.35) return { text: '머문 시간의 ' + Math.round(zmax * 100) + '%가 한 구역에 몰려 있었어요. 활동 구역을 확인해 보세요.', frame: null };
    if (!run) return { text: '고속 달리기(초속 ' + '5.5m 이상)가 한 번도 없었어요. 속도를 낼 장면이 있었는지 살펴보세요.', frame: null };
    return { text: '가장 빨랐던 장면은 ' + fmtTime(run.start / fps) + '쯤이에요(평균 초속 ' + run.avg.toFixed(1) + 'm). 그 장면을 다시 확인해 보세요.', frame: run.start };
  }
  // ---- 기록 잇기 ----
  // 한 선수의 기록 = 조각의 목록 [{track, from, to}] (프레임, 양끝 포함, 시간 순, 서로 겹치지 않음)
  const last = (t) => t.f0 + t.n - 1;
  const foot = (b) => [b[0] + b[2] / 2, b[1] + b[3]];
  const stitch = {
    GAP: 125,      // 끊긴 뒤 이 프레임 수 안에 나타나는 기록만 후보로 본다 (25fps에서 5초)
    REACH: [2.0, 0.4],   // 후보 거리 한계 = 박스 높이 × (2.0 + 0.4 × 지난 프레임 수)
    chainBox(parts, byId, f) {       // 그 프레임에서 내 박스와 그 박스가 속한 기록
      for (const p of parts) if (f >= p.from && f <= p.to) { const b = boxAt(byId[p.track], f); return b ? { box: b, track: p.track } : null; }
      return null;
    },
    range(parts) { return parts.length ? [parts[0].from, parts[parts.length - 1].to] : null; },
    // f부터는 이 기록이 나다: f 이후의 조각은 버리고 이 기록을 끝까지 붙인다
    continueFrom(parts, byId, f, track) {
      const t = byId[track], out = [];
      for (const p of parts) { if (p.from >= f) continue; out.push({ track: p.track, from: p.from, to: Math.min(p.to, f - 1) }); }
      const from = Math.max(f, t.f0); if (from <= last(t)) out.push({ track, from, to: last(t) });
      return out;
    },
    // 이음매 맞추기. 사람이 멈춘 프레임은 추적기가 두 선수의 기록을 맞바꾼 프레임과 조금 어긋나기 마련이라,
    // 멈춘 곳에서 그대로 갈아타면 그 사이 잠깐 다른 선수가 내 기록에 들어간다(나 → 다른 선수 → 나. 12/7).
    // f의 앞뒤 SNAP_SEC초 안의 프레임마다 "여기서 앞 기록(a)에서 갈아탈 기록(b)으로 넘어간다"고 해 보고, 이어 붙인 발 위치의 경로가 가장 매끄러운 곳을 고른다.
    // 매끄러움 = 그 구간에서 프레임 사이 움직임이 바뀐 양(가속도 크기)의 합. 잘못된 곳에서 넘어가면 다른 선수에게 갔다 오느라 두 번 튄다.
    // (넘어가는 순간의 거리만 보면 두 선수가 엇갈리는 한가운데가 뽑혀서, 실제로 뒤바뀐 프레임과 다를 수 있다)
    // lo~hi: 이음매가 놓일 수 있는 범위. 고른 곳에서도 박스 높이의 SNAP_MAX배보다 크게 튀면(엇갈린 것이 아니면) f 그대로 둔다
    SNAP_SEC: 1.5, SNAP_MAX: 0.6,
    snap(byId, a, b, f, fps, lo, hi) {
      const A = byId[a], B = byId[b], w = Math.round(stitch.SNAP_SEC * fps), t0 = f - w - 2, t1 = f + w + 2;
      const fa = [], fb = []; for (let t = t0; t <= t1; t++) { const p = boxAt(A, t), q = boxAt(B, t); fa.push(p ? foot(p) : null); fb.push(q ? foot(q) : null); }
      const at = (g, t) => (t < g ? fa : fb)[t - t0];        // g에서 넘어간다고 할 때 t의 발 위치
      const rough = (g) => { let s = 0; for (let t = t0 + 1; t < t1; t++) { const u = at(g, t - 1), v = at(g, t), x = at(g, t + 1); if (u && v && x) s += Math.hypot(x[0] - 2 * v[0] + u[0], x[1] - 2 * v[1] + u[1]); } return s; };
      const jump = (g) => { const p = boxAt(A, g - 1), q = boxAt(B, g); return p && q ? Math.hypot(foot(q)[0] - foot(p)[0], foot(q)[1] - foot(p)[1]) / Math.max(p[3], q[3]) : null; };
      let best = null;
      for (let g = Math.max(f - w, lo); g <= Math.min(f + w, hi); g++) {
        if (jump(g) == null) continue; const c = rough(g);
        if (!best || c < best.c - 1e-9 || (c <= best.c + 1e-9 && Math.abs(g - f) < Math.abs(best.g - f))) best = { g, c };
      }
      return best && jump(best.g) <= stitch.SNAP_MAX && (jump(f) == null || best.c < rough(f) - 1e-9) ? best.g : f;
    },
    // 중간에서 다른 기록으로 갈아탔는데 그 기록이 전에 이어 둔 것보다 먼저 끝나면, 그 뒤는 전에 이어 둔 조각을 되살린다.
    // 추적기가 두 선수의 번호를 맞바꿨다가 한쪽 기록이 끝나는 경우(나 = #3 → #8 → #3)에, 갈아탄 뒤가 통째로 비지 않게 한다(12/8).
    // 끝나는 자리에서 두 박스가 가까울 때만 되살린다(후보를 고를 때와 같은 한계). 멀면 다른 선수이니 비워 두고 사람이 잇게 한다.
    // 되살린 조각으로 돌아가는 이음매도 갈아탈 때처럼 가장 매끄러운 프레임으로 맞춘다(기록이 끝나기 조금 전에 이미 번호가 되바뀌어 있기 쉽다).
    // 반환 {parts, at: 되살린 조각이 시작하는 프레임 또는 null}
    restoreTail(old, next, byId, fps) {
      const none = { parts: next, at: null }; if (!next.length) return none;
      const lp = next[next.length - 1], end = lp.to, tail = []; let from0 = null;
      for (const p of old) if (p.to > end) { if (from0 == null) from0 = p.from; tail.push({ track: p.track, from: Math.max(p.from, end + 1), to: p.to }); }
      if (!tail.length || tail[0].from - end > stitch.GAP) return none;
      let b = null; for (let k = 0; k < 25 && !b; k++) b = boxAt(byId[lp.track], end - k);
      let q = null, g = tail[0].from; for (; g <= Math.min(tail[0].to, tail[0].from + 25) && !q; g++) q = boxAt(byId[tail[0].track], g);
      if (!b || !q) return none;
      const dt = g - 1 - end, d = Math.hypot(foot(q)[0] - foot(b)[0], foot(q)[1] - foot(b)[1]) / b[3];
      if (d > stitch.REACH[0] + stitch.REACH[1] * dt) return none;
      if (tail[0].from === end + 1 && tail[0].track !== lp.track) {
        const at = stitch.snap(byId, lp.track, tail[0].track, end + 1, fps || 25, Math.max(lp.from + 1, from0), end + 1);
        if (at !== end + 1) { tail[0].from = at; return { parts: next.slice(0, -1).concat([{ track: lp.track, from: lp.from, to: at - 1 }], tail), at }; }
      }
      return { parts: next.concat(tail), at: tail[0].from };
    },
    // f쯤부터는 이 기록이 나다: 이음매를 맞춘 뒤 잇는다. 반환 {parts, frame(실제 이음매), moved(옮긴 프레임 수), restored(뒤를 되살렸으면 그 프레임)}
    handover(parts, byId, f, track, fps) {
      const h = stitch.switchAt(parts, byId, f, track, fps), r = stitch.restoreTail(parts, h.parts, byId, fps);
      return { parts: r.parts, frame: h.frame, moved: h.moved, restored: r.at };
    },
    switchAt(parts, byId, f, track, fps) {
      let prev = null; for (const p of parts) if (p.from < f) prev = p;
      const plain = () => ({ parts: stitch.continueFrom(parts, byId, f, track), frame: f, moved: 0 });
      if (!prev || prev.track === track || !byId[track]) return plain();
      // 앞 조각이 f까지 이어져 있을 때만(바로 앞에서 자른 경우 포함) 그 기록을 f 뒤로 더 쓸 수 있다. 떨어져 있으면 앞으로만 당긴다
      const A = byId[prev.track], joined = prev.to >= f - 1, hi = joined ? last(A) + 1 : prev.to + 1;
      const g = stitch.snap(byId, prev.track, track, f, fps, Math.max(prev.from + 1, byId[track].f0), Math.min(hi, last(byId[track])));
      if (g === f) return plain();
      const out = []; for (const p of parts) { if (p === prev) break; out.push(p); }
      out.push({ track: prev.track, from: prev.from, to: Math.min(joined ? last(A) : prev.to, g - 1) });
      return { parts: stitch.continueFrom(out, byId, g, track), frame: g, moved: g - f };
    },
    // 내 기록이 시작되기 전 구간을 이 기록으로 채운다
    prepend(parts, byId, track) {
      const t = byId[track], to = Math.min(parts[0].from - 1, last(t));
      return to >= t.f0 ? [{ track, from: t.f0, to }].concat(parts) : parts;
    },
    // f부터는 내가 아니다
    cut(parts, f) {
      const out = [];
      for (const p of parts) { if (p.from >= f) continue; out.push({ track: p.track, from: p.from, to: Math.min(p.to, f - 1) }); }
      return out;
    },
    // 내 기록이 끝난 뒤(dir=1) 또는 시작되기 전(dir=-1)에 이어질 만한 기록을 가까운 순서로
    candidates(tracks, byId, parts, dir, fps, limit) {
      if (!parts.length) return [];
      const edge = dir > 0 ? parts[parts.length - 1] : parts[0], e = dir > 0 ? edge.to : edge.from; let ref = null;
      for (let k = 0; k < 25 && !ref; k++) ref = boxAt(byId[edge.track], e - dir * k);
      if (!ref) return [];
      // 끊기기 직전 0.4초의 움직임이 1초까지 이어진다고 보고 예상 위치를 잡는다
      const rf = foot(ref), prev = boxAt(byId[edge.track], e - dir * 10), vel = prev ? [(rf[0] - foot(prev)[0]) / 10, (rf[1] - foot(prev)[1]) / 10] : [0, 0], out = [];
      for (const t of tracks) {
        if (t.id === edge.track) continue;
        for (let dt = 1; dt <= stitch.GAP; dt++) {
          const g = e + dir * dt; if (g < t.f0 || g > last(t)) { if ((dir > 0 && g > last(t)) || (dir < 0 && g < t.f0)) break; continue; }
          const b = boxAt(t, g); if (!b) continue;
          const k = Math.min(dt, fps), d = Math.hypot(foot(b)[0] - rf[0] - vel[0] * k, foot(b)[1] - rf[1] - vel[1] * k) / ref[3];
          // 내 기록이 끊기기 전부터 따로 있던 기록은 다른 선수일 가능성이 높아 뒤로 보낸다
          const existed = dir > 0 ? t.f0 <= e : last(t) >= e;
          // 유니폼 색으로 나눈 팀이 다르면 뒤로 보낸다(빼지는 않는다: 기록이 중간에 다른 선수로 바뀐 경우 팀이 틀릴 수 있다)
          const mine = byId[edge.track].team, otherTeam = mine >= 0 && t.team >= 0 && t.team !== mine;
          if (d <= stitch.REACH[0] + stitch.REACH[1] * dt) out.push({ track: t.id, frame: g, dt, existed, otherTeam, score: d + dt / fps + (existed ? 1.5 : 0) + (otherTeam ? 1 : 0) });
          break;      // 그 기록이 처음(또는 마지막으로) 보이는 프레임만 본다
        }
      }
      return out.sort((a, b) => a.score - b.score).slice(0, limit || 5);
    },
    // 내 박스가 다른 기록의 박스와 겹친 구간: 겹친 뒤 다른 선수로 넘어갔는지 확인할 곳
    crossings(tracks, byId, parts, minIou, mergeGap) {
      const hits = [];
      for (const p of parts) {
        const me = byId[p.track];
        for (let f = p.from; f <= p.to; f++) {
          const a = boxAt(me, f); if (!a) continue;
          for (const t of tracks) {
            if (t.id === p.track) continue; const b = boxAt(t, f); if (!b) continue;
            const w = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]), h = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]);
            if (w > 0 && h > 0 && w * h / (a[2] * a[3] + b[2] * b[3] - w * h) >= (minIou || 0.2)) { hits.push(f); break; }
          }
        }
      }
      const out = [];
      for (const f of hits) { const c = out[out.length - 1]; if (c && f - c.end <= (mergeGap || 25)) c.end = f; else out.push({ start: f, end: f }); }
      return out;
    },
  };
  const api = { NONE, clamp, frameAt, fmtTime, boxAt, posAt, speedAt, pickBox, pickDot, halves, advice, stitch };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.TLCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
