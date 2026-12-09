// FootballMaster — 복기 화면과 선수 리포트. 서버가 만든 결과(/api/videos/<id>/data)를 읽는다.
window.TLStart = function () {
  'use strict';
  const C = window.TLCore, SOURCES = window.TL_SOURCES || {};
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const svg = (tag, attrs) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
  const TEAM = {
    '0': { name: '왼쪽 팀', fill: '#1F4E9E', stroke: '#FFFFFF', box: '#9DBBFF' },
    '1': { name: '오른쪽 팀', fill: '#FFFFFF', stroke: '#17211C', box: '#FFFFFF' },
    '-1': { name: '기록', fill: '#C9CEC9', stroke: '#17211C', box: '#DCE8E0' },
  };
  const HI = '#FF9A4D', TRAIL_SEC = 30, CROP = [640, 360];
  // 유니폼 색으로 나눈 팀(서버의 팀 나누기 결과). 두 팀을 찾았을 때만 있다. 색은 실제 옷 색이라, 어두운 색에는 밝은 테두리를 두른다
  const hasTeams = () => !src.has_identity && (src.teams || []).length === 2;
  const dark = (hex) => { const n = parseInt(hex.slice(1), 16); return 0.299 * (n >> 16) + 0.587 * (n >> 8 & 255) + 0.114 * (n & 255) < 110; };
  function look(p) {
    if (!hasTeams()) return TEAM[src.has_identity ? p.team : -1];
    if (!(p.team >= 0)) return NO_TEAM;
    const c = src.teams[p.team].color, d = dark(c); return { name: src.teams[p.team].name, fill: c, stroke: d ? '#FFFFFF' : '#17211C', box: c, halo: d ? 'rgba(255,255,255,.75)' : 'rgba(0,0,0,.45)' };
  }
  const NO_TEAM = { name: '팀 없음', fill: 'rgba(255,255,255,.18)', stroke: '#E3EAE5', box: '#DCE8E0', hollow: true };      // 팀 없음은 속이 빈 점으로 구분한다
  const teamName = (t) => t >= 0 ? src.teams[t].name : '팀 없음';
  let teamFilter = null;              // 선수 목록에서 고른 팀(null이면 전체)
  const video = $('video'), overlay = $('overlay'), follow = $('follow'), minimap = $('minimap');
  let src, players, byId, sel, videoId, fps = 25, frames = 1, t0 = 0, frame = 0, lastCenter = null, currentAdvice = null;

  if (!C || !Object.keys(SOURCES).length) { $('loadError').hidden = false; $('loadError').textContent = '처리 결과를 읽지 못했어요.'; return; }

  // ---------- 데이터 선택 ----------
  for (const key of ['gt', 'track']) if (SOURCES[key]) { const o = el('option', null, SOURCES[key].label); o.value = key; $('sourceSelect').appendChild(o); }
  function setSource(key) {
    src = SOURCES[key]; setMap(src.pitch); players = src.players; byId = new Map(players.map(p => [p.id, p])); fps = src.clip.fps; frames = src.clip.frames; t0 = src.clip.t0 || 0;
    if (!video.getAttribute('src')) video.src = src.clip.video;
    // 영상 틀을 이 영상의 가로세로 비율로 맞춘다(박스는 틀 전체에 그려서, 비율이 다르면 영상과 어긋난다). 16:9처럼 높은 영상은 화면 높이의 70%까지만
    const wrap = $('videoWrap'); wrap.style.aspectRatio = src.clip.width + ' / ' + src.clip.height; wrap.style.maxWidth = 'calc(70vh * ' + (src.clip.width / src.clip.height).toFixed(4) + ')'; wrap.style.margin = '0 auto';
    videoId = src.clip.id;
    document.body.classList.toggle('no-pos', !src.has_positions);
    buildChips(); buildLegend();
    const def = players[0];
    select(def.id);
  }
  function label(p) { return p.name + (p.role === 1 ? ' (골키퍼)' : ''); }
  // 닉네임과 상관없이 그 기록을 가리키는 이름(예: 기록 #14). 닉네임을 붙였을 때만 이름 옆에 작게 보여 준다
  const tagOf = (p) => p.tag || (p.kind === 'track' ? '기록 #' + p.id : '');
  const nicked = (p) => !src.has_identity && !!tagOf(p) && p.name !== tagOf(p);
  function buildChips() {
    const box = $('chipGroups'); box.textContent = '';
    const teams = hasTeams();
    const groups = src.has_identity ? [0, 1].map(t => [TEAM[t].name, players.filter(p => p.team === t).sort((a, b) => a.role - b.role || a.jersey - b.jersey)])
      : [['기록', teams && teamFilter != null ? players.filter(p => p.team === teamFilter) : players]];
    for (const [name, list] of groups) {
      const row = el('div', 'chip-row'), strip = el('div', 'chip-list');      // 팀 고르기는 제자리에 두고 기록 목록만 옆으로 넘긴다
      if (teams) row.appendChild(teamPicker()); else row.appendChild(el('span', null, name));
      for (const p of list) {
        const b = el('button', 'chip', src.has_identity ? label(p) : p.name); b.type = 'button'; b.dataset.id = p.id;
        if (teams && p.team >= 0) { const i = el('i', 'team-dot'); i.style.background = look(p).fill; i.title = teamName(p.team); b.prepend(i); }      // 팀 없음은 점을 붙이지 않는다
        if (!src.has_identity) { if (nicked(p)) { b.classList.add('nick'); b.title = tagOf(p); b.appendChild(el('small', null, tagOf(p).replace('기록 ', ''))); } b.appendChild(el('small', null, C.fmtTime(p.observed_sec))); }
        b.addEventListener('click', () => select(p.id)); strip.appendChild(b);
      }
      row.appendChild(strip); box.appendChild(row);
    }
  }
  // 팀 고르기: 전체 / 팀 1 / 팀 2 / 팀 없음. 한 줄을 그대로 쓰면서 자기 팀만 추려 볼 수 있게 한다
  function teamPicker() {
    const box = el('span', 'team-pick'); box.setAttribute('role', 'group'); box.setAttribute('aria-label', '팀 고르기');
    const add = (t, text, color) => {
      const n = t == null ? players.length : players.filter(p => p.team === t).length; if (t != null && !n) return;
      const b = el('button', null); b.type = 'button'; b.setAttribute('aria-pressed', teamFilter === t); if (t != null) b.dataset.team = t;
      if (t != null) { const i = el('i', 'team-dot' + (color ? '' : ' none')); if (color) i.style.background = color; b.appendChild(i); }
      b.appendChild(document.createTextNode(text)); b.appendChild(el('small', null, String(n)));
      b.addEventListener('click', () => { teamFilter = t; buildChips(); select(sel.id, true); }); box.appendChild(b);
    };
    add(null, '전체'); src.teams.forEach((t, i) => add(i, t.name, t.color)); add(-1, '팀 없음');
    return box;
  }
  function buildLegend() {
    const lg = $('mapLegend'); lg.textContent = '';
    const add = (fill, text) => { const s = el('span'); const i = el('i', 'lg dot' + (fill ? '' : ' none')); if (fill) i.style.background = fill; s.appendChild(i); s.appendChild(document.createTextNode(text)); lg.appendChild(s); };
    if (src.has_identity) { add(TEAM[0].fill, TEAM[0].name); add(TEAM[1].fill, TEAM[1].name); }
    else if (hasTeams()) { src.teams.forEach(t => add(t.color, t.name)); add(null, '팀 없음'); }
    else add(TEAM[-1].fill, '추적 기록');
    add(HI, '선택한 선수와 경로');
  }
  // keepFilter: 팀 단추를 직접 눌렀을 때. 그때는 고른 팀을 그대로 두고, 선택한 기록의 팀만 주황 테두리로 알려 준다
  function select(id, keepFilter) {
    if (!byId.has(id)) return; sel = byId.get(id); lastCenter = null;
    if (hasTeams()) {
      // 기록을 고르면(목록, 영상, 미니맵 어디서든) 그 기록의 팀이 팀 단추에 보이게 한다. 한 팀만 보고 있었다면 목록도 그 팀으로 옮긴다
      const team = sel.team >= 0 ? sel.team : -1;
      if (!keepFilter && teamFilter != null && teamFilter !== team) { teamFilter = team; buildChips(); }
      document.querySelectorAll('.team-pick button').forEach(b => b.classList.toggle('of-sel', b.dataset.team === String(team)));
    }
    document.querySelectorAll('.chip').forEach(c => { const on = Number(c.dataset.id) === id; c.classList.toggle('sel', on); c.setAttribute('aria-pressed', on); });
    $('followTitle').textContent = '확대 화면 · ' + label(sel) + ' 따라가기';
    const chip = document.querySelector('.chip.sel'); if (chip && chip.scrollIntoView) chip.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    closeRename(); $('renameBtn').hidden = src.has_identity; $('renameBtn').textContent = nicked(sel) || sel.kind !== 'track' ? '이름 바꾸기' : '닉네임 붙이기';
    renderTimeline(); renderSummary(); renderReport(); draw();
  }

  // ---------- 닉네임 ----------
  // 기록에 이름을 붙인다. 화면은 바로 바꾸고 서버에는 뒤에서 저장한다(실패하면 되돌리고 알린다)
  function closeRename() { $('renameForm').hidden = true; $('renameBtn').hidden = false; }
  $('renameBtn').addEventListener('click', () => {
    $('renameLabel').textContent = tagOf(sel) + (nicked(sel) && sel.kind === 'track' ? ' · 지우려면 비우고 저장' : '');
    $('renameInput').value = nicked(sel) || sel.kind !== 'track' ? sel.name : ''; $('renameForm').hidden = false; $('renameBtn').hidden = true; $('renameInput').focus(); $('renameInput').select();
  });
  $('renameCancel').addEventListener('click', closeRename);
  $('renameInput').addEventListener('keydown', (e) => { if (e.key === 'Escape') closeRename(); });
  $('renameForm').addEventListener('submit', async (e) => {
    e.preventDefault(); const p = sel, before = p.name, name = $('renameInput').value.trim().replace(/\s+/g, ' ').slice(0, 12);
    const apply = (n) => { p.name = n; buildChips(); select(sel.id); };
    $('renameMsg').hidden = true; apply(name || (p.kind === 'track' ? tagOf(p) : before));
    try {
      const r = await fetch('/api/videos/' + encodeURIComponent(videoId) + '/names', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: p.id, name }) });
      const out = await r.json(); if (!r.ok) throw new Error(out.error || '이름을 저장하지 못했어요.');
      if (out.name !== p.name) apply(out.name);
    } catch (err) { apply(before); $('renameMsg').hidden = false; $('renameMsg').textContent = (err && err.message) || '이름을 저장하지 못했어요.'; }
  });

  // ---------- 영상과 프레임 ----------
  const seekFrame = (f) => { video.currentTime = Math.min(video.duration || 1e9, t0 + (C.clamp(f, 0, frames - 1) + 0.5) / fps); };
  function tick(now, meta) { frame = C.frameAt(meta ? meta.mediaTime : video.currentTime, fps, frames, t0); draw(); schedule(); }
  function schedule() { if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(tick); else requestAnimationFrame(() => tick()); }
  function refresh() { frame = C.frameAt(video.currentTime, fps, frames, t0); draw(); }
  video.addEventListener('seeked', refresh); video.addEventListener('timeupdate', refresh); video.addEventListener('loadeddata', refresh);
  video.addEventListener('play', () => { $('playBtn').textContent = '정지'; });
  // 휴대폰(특히 아이폰)은 재생하기 전에는 영상 장면을 받아 두지 않아 화면이 빈다: 잠깐 기다려도 장면이 없으면 소리 없이 틀었다가 바로 멈춘다
  video.addEventListener('loadedmetadata', () => setTimeout(() => { if (video.readyState >= 2 || !video.paused) return; const p = video.play(); if (p && p.then) p.then(() => video.pause()).catch(() => {}); }, 800));
  video.addEventListener('pause', () => { $('playBtn').textContent = '재생'; });
  video.addEventListener('error', () => { $('loadError').hidden = false; $('loadError').textContent = '영상 파일을 열지 못했어요. 처리가 끝났는지 확인해 주세요.'; });
  $('playBtn').addEventListener('click', () => { if (video.paused) video.play(); else video.pause(); });
  $('speed').addEventListener('change', (e) => { video.playbackRate = Number(e.target.value); });
  document.addEventListener('keydown', (e) => {
    if (e.target.closest('input,select,textarea,button')) return;
    if (e.code === 'Space') { e.preventDefault(); $('playBtn').click(); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); seekFrame(frame - fps); }
    if (e.key === 'ArrowRight') { e.preventDefault(); seekFrame(frame + fps); }
  });

  // ---------- 그리기 ----------
  function sizeOverlay() {
    const r = $('videoWrap').getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
    if (overlay.width !== w || overlay.height !== h) { overlay.width = w; overlay.height = h; }
  }
  function cropRect() {
    const b = C.boxAt(sel, frame); if (b) lastCenter = [b[0] + b[2] / 2, b[1] + b[3] / 2];
    if (!lastCenter) return null;
    const W = src.clip.width, H = src.clip.height;
    return [C.clamp(lastCenter[0] - CROP[0] / 2, 0, W - CROP[0]), C.clamp(lastCenter[1] - CROP[1] / 2, 0, H - CROP[1]), CROP[0], CROP[1]];
  }
  function drawOverlay(crop) {
    sizeOverlay(); const ctx = overlay.getContext('2d'), k = overlay.width / src.clip.width, dpr = window.devicePixelRatio || 1;
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    for (const p of players) {
      if (p === sel) continue; const b = C.boxAt(p, frame); if (!b) continue;
      const t = look(p);
      if (t.halo) { ctx.strokeStyle = t.halo; ctx.lineWidth = 3.5 * dpr; ctx.strokeRect(b[0] * k, b[1] * k, b[2] * k, b[3] * k); }
      ctx.strokeStyle = t.box; ctx.lineWidth = (t.halo ? 1.75 : 1) * dpr; ctx.strokeRect(b[0] * k, b[1] * k, b[2] * k, b[3] * k);
    }
    if (crop) { ctx.strokeStyle = HI; ctx.lineWidth = dpr; ctx.setLineDash([6 * dpr, 4 * dpr]); ctx.strokeRect(crop[0] * k, crop[1] * k, crop[2] * k, crop[3] * k); ctx.setLineDash([]); }
    const b = C.boxAt(sel, frame);
    if (b) {
      ctx.strokeStyle = HI; ctx.lineWidth = 3 * dpr; ctx.strokeRect(b[0] * k - 2 * dpr, b[1] * k - 2 * dpr, b[2] * k + 4 * dpr, b[3] * k + 4 * dpr);
      ctx.font = '700 ' + 13 * dpr + 'px sans-serif'; const t = sel.name, tw = ctx.measureText(t).width + 12 * dpr, tx = C.clamp((b[0] + b[2] / 2) * k - tw / 2, 0, overlay.width - tw), ty = Math.max(0, b[1] * k - 24 * dpr);
      ctx.fillStyle = HI; ctx.fillRect(tx, ty, tw, 19 * dpr); ctx.fillStyle = '#2A1300'; ctx.textBaseline = 'middle'; ctx.fillText(t, tx + 6 * dpr, ty + 10 * dpr);
    }
  }
  function drawFollow(crop) {
    const ctx = follow.getContext('2d'), k = follow.width / CROP[0];
    ctx.fillStyle = '#264a37'; ctx.fillRect(0, 0, follow.width, follow.height);
    const b = C.boxAt(sel, frame); $('followMsg').hidden = !!b;
    if (!crop) return;
    try { if (video.readyState >= 2) ctx.drawImage(video, crop[0], crop[1], crop[2], crop[3], 0, 0, follow.width, follow.height); } catch (e) { /* 영상이 아직 준비되지 않음 */ }
    for (const p of players) {
      if (p === sel) continue; const q = C.boxAt(p, frame); if (!q) continue;
      if (q[0] + q[2] < crop[0] || q[0] > crop[0] + crop[2] || q[1] + q[3] < crop[1] || q[1] > crop[1] + crop[3]) continue;
      const t = look(p);
      if (t.halo) { ctx.strokeStyle = t.halo; ctx.lineWidth = 4; ctx.strokeRect((q[0] - crop[0]) * k, (q[1] - crop[1]) * k, q[2] * k, q[3] * k); }
      ctx.strokeStyle = t.box; ctx.lineWidth = t.halo ? 2 : 1.5; ctx.strokeRect((q[0] - crop[0]) * k, (q[1] - crop[1]) * k, q[2] * k, q[3] * k);
    }
    if (b) {
      const x = (b[0] - crop[0]) * k, y = (b[1] - crop[1]) * k; ctx.strokeStyle = HI; ctx.lineWidth = 4; ctx.strokeRect(x - 3, y - 3, b[2] * k + 6, b[3] * k + 6);
      const v = C.speedAt(sel, frame, fps), t = sel.name + (v == null ? '' : ' · ' + v.toFixed(1) + ' m/s');
      ctx.font = '700 22px sans-serif'; const tw = ctx.measureText(t).width + 16, tx = C.clamp(x + b[2] * k / 2 - tw / 2, 0, follow.width - tw), ty = Math.max(0, y - 40);
      ctx.fillStyle = HI; ctx.fillRect(tx, ty, tw, 30); ctx.fillStyle = '#2A1300'; ctx.textBaseline = 'middle'; ctx.fillText(t, tx + 8, ty + 16);
    }
  }
  // 미니맵: 경기장 좌표(m) -> 캔버스 좌표. 영상과 같은 방향(카메라 쪽이 아래)이다.
  // 경기장 크기와 표시 크기는 결과마다 다르다(작은 경기장. 12/5)
  const STD = { circle: 9.15, pen_depth: 16.5, pen_width: 40.32, goal_depth: 5.5, goal_width: 18.32 };
  let MAP = null;
  function setMap(pitch) {
    const L = (pitch && pitch.length) || 105, Wd = (pitch && pitch.width) || 68, k = Math.min((minimap.width - 30) / L, (minimap.height - 30) / Wd);
    MAP = { k, ox: (minimap.width - L * k) / 2, oy: (minimap.height - Wd * k) / 2, L, Wd, m: Object.assign({}, STD, (pitch && pitch.marks) || {}) };
  }
  const mx = (x) => MAP.ox + (x + MAP.L / 2) * MAP.k, my = (y) => MAP.oy + (y + MAP.Wd / 2) * MAP.k;
  function pitchLines(ctx, color, M) {      // M: 그릴 곳의 축척과 여백(없으면 미니맵)
    M = M || MAP; const k = M.k, hl = M.L / 2, hw = M.Wd / 2, m = M.m, X = (x) => M.ox + (x + hl) * k, Y = (y) => M.oy + (y + hw) * k;
    ctx.strokeStyle = color || '#FFFFFF'; ctx.lineWidth = 3;
    ctx.strokeRect(X(-hl), Y(-hw), M.L * k, M.Wd * k);
    ctx.beginPath(); ctx.moveTo(X(0), Y(-hw)); ctx.lineTo(X(0), Y(hw)); ctx.stroke();
    ctx.beginPath(); ctx.arc(X(0), Y(0), m.circle * k, 0, Math.PI * 2); ctx.stroke();
    for (const s of [-1, 1]) {
      ctx.strokeRect(s < 0 ? X(-hl) : X(hl - m.pen_depth), Y(-m.pen_width / 2), m.pen_depth * k, m.pen_width * k);
      ctx.strokeRect(s < 0 ? X(-hl) : X(hl - m.goal_depth), Y(-m.goal_width / 2), m.goal_depth * k, m.goal_width * k);
    }
  }
  function drawMinimap() {
    const ctx = minimap.getContext('2d'); ctx.fillStyle = '#2E7D4F'; ctx.fillRect(0, 0, minimap.width, minimap.height); pitchLines(ctx);
    ctx.strokeStyle = '#FFB070'; ctx.lineWidth = 6; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.beginPath(); let pen = false;
    for (let f = Math.max(sel.f0, frame - TRAIL_SEC * fps); f <= frame; f += 5) { const q = C.posAt(sel, f); if (!q) { pen = false; continue; } if (pen) ctx.lineTo(mx(q[0]), my(q[1])); else ctx.moveTo(mx(q[0]), my(q[1])); pen = true; }
    ctx.stroke();
    for (const p of players) {
      if (p === sel) continue; const q = C.posAt(p, frame); if (!q) continue; const t = look(p);
      ctx.beginPath(); ctx.arc(mx(q[0]), my(q[1]), 11, 0, Math.PI * 2); ctx.fillStyle = t.fill; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = t.stroke; ctx.stroke();
    }
    const q = C.posAt(sel, frame);
    if (q) {
      ctx.beginPath(); ctx.arc(mx(q[0]), my(q[1]), 15, 0, Math.PI * 2); ctx.fillStyle = HI; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = '#2A1300'; ctx.stroke();
      ctx.font = '700 24px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'; ctx.lineWidth = 4; ctx.strokeStyle = '#17211C'; ctx.strokeText(sel.name, mx(q[0]), my(q[1]) - 22); ctx.fillStyle = '#FFFFFF'; ctx.fillText(sel.name, mx(q[0]), my(q[1]) - 22); ctx.textAlign = 'start';
    }
  }
  function draw() {
    if (!sel) return; const crop = cropRect();
    if (!$('viewReview').hidden) { drawOverlay(crop); drawFollow(crop); if (src.has_positions) drawMinimap(); }
    $('clock').textContent = C.fmtTime(frame / fps) + ' / ' + C.fmtTime(frames / fps);
    $('tlHead').style.left = (frame / frames * 100) + '%'; $('timeline').setAttribute('aria-valuenow', Math.round(frame / frames * 100));
  }

  // ---------- 선택 ----------
  overlay.addEventListener('click', (e) => {
    const r = overlay.getBoundingClientRect(), vx = (e.clientX - r.left) / r.width * src.clip.width, vy = (e.clientY - r.top) / r.height * src.clip.height;
    const id = C.pickBox(players, frame, vx, vy, 45); if (id != null) select(id);
  });
  minimap.addEventListener('click', (e) => {
    const r = minimap.getBoundingClientRect(), cx = (e.clientX - r.left) / r.width * minimap.width, cy = (e.clientY - r.top) / r.height * minimap.height;
    const id = C.pickDot(players, frame, (cx - MAP.ox) / MAP.k - MAP.L / 2, (cy - MAP.oy) / MAP.k - MAP.Wd / 2, 4); if (id != null) select(id);
  });

  // ---------- 타임라인과 요약 ----------
  function renderTimeline() {
    const seg = $('tlSegments'), marks = $('tlMarks'); seg.textContent = ''; marks.textContent = '';
    for (const [s, e] of sel.segments) { const i = el('i'); i.style.left = (s / frames * 100) + '%'; i.style.width = ((e - s) / frames * 100) + '%'; seg.appendChild(i); }
    for (const j of sel.jumps) { const i = el('i', 'jump'); i.style.left = (j / frames * 100) + '%'; marks.appendChild(i); }
    $('lgJump').hidden = !sel.jumps.length;
    for (const r of sel.fast_runs) { const i = el('i', r.sprint ? 'sprint' : null); i.style.left = (r.start / frames * 100) + '%'; i.style.width = ((r.end - r.start) / frames * 100) + '%'; marks.appendChild(i); }
  }
  $('timeline').addEventListener('click', (e) => { const r = $('timeline').getBoundingClientRect(); seekFrame(Math.floor((e.clientX - r.left) / r.width * frames)); });
  $('timeline').addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft') { e.preventDefault(); seekFrame(frame - fps); } if (e.key === 'ArrowRight') { e.preventDefault(); seekFrame(frame + fps); } });
  function renderSummary() {
    $('toReport').textContent = label(sel) + ' 리포트 전체 보기';
    if (!src.has_positions) { $('sumDistLabel').textContent = '기록된 시간'; $('sumDist').textContent = C.fmtTime(sel.observed_sec); return; }
    $('sumDistLabel').textContent = '이동 거리 (' + C.fmtTime(sel.observed_sec) + ' 관측)';
    $('sumDist').textContent = Math.round(sel.distance_m) + ' m'; $('sumTop').textContent = sel.top_speed.toFixed(2) + ' m/s';
    $('sumHsr').textContent = sel.hsr_count + '회 · ' + Math.round(sel.hsr_distance_m) + ' m'; $('sumSprint').textContent = sel.sprint_count + '회';
    $('toReport').textContent = label(sel) + ' 리포트 전체 보기';
  }

  // ---------- 리포트 ----------
  function goScene(f) { setView('review'); seekFrame(f); const p = video.play(); if (p && p.catch) p.catch(() => {}); window.scrollTo({ top: 0 }); }
  function tile(title, value, extra) {      // 다른 기록과의 비교(평균, 막대)는 넣지 않는다(11/25 결정)
    const t = el('div', 'tile'); t.appendChild(el('span', null, title)); t.appendChild(el('b', null, value));
    t.appendChild(el('small', null, extra || ''));      // 빈 줄이라도 넣어 다섯 칸의 높이와 글자 줄을 맞춘다
    return t;
  }
  function renderReport() {
    if (!src.has_positions) return;      // 경기장을 맞춘 뒤에만 리포트가 열린다
    const P = src.params;
    $('repClip').textContent = src.clip.label + (src.has_identity ? ' · ' + TEAM[sel.team].name : hasTeams() && sel.team >= 0 ? ' · ' + teamName(sel.team) : ' · 추적 결과') + (nicked(sel) ? ' · ' + tagOf(sel) : '');
    $('repName').textContent = label(sel) + (src.has_identity ? ' 선수 리포트' : ' 리포트');
    const tt = $('repTitles'); tt.textContent = ''; for (const t of sel.titles) tt.appendChild(el('span', null, t));
    currentAdvice = C.advice(sel, fps); $('repAdvice').textContent = currentAdvice.text; $('adviceBtn').hidden = currentAdvice.frame == null;
    const tiles = $('repTiles'); tiles.textContent = '';
    tiles.appendChild(tile('이동 거리', Math.round(sel.distance_m) + ' m', C.fmtTime(sel.observed_sec) + ' 관측'));
    tiles.appendChild(tile('평균 속도', sel.avg_speed.toFixed(2) + ' m/s', '시속 ' + (sel.avg_speed * 3.6).toFixed(1) + 'km'));
    tiles.appendChild(tile('최고 속도', sel.top_speed.toFixed(2) + ' m/s', '시속 ' + (sel.top_speed * 3.6).toFixed(1) + 'km'));
    tiles.appendChild(tile('고속 달리기', sel.hsr_count + '회 · ' + Math.round(sel.hsr_distance_m) + ' m', P.hsr + ' m/s 이상'));
    tiles.appendChild(tile('스프린트', sel.sprint_count + '회', P.sprint.toFixed(1) + ' m/s 이상'));
    drawHeat();
    // 빠르게 달린 장면
    const runs = $('runs'); runs.textContent = '';
    if (!sel.fast_runs.length) runs.appendChild(el('p', 'empty', '초속 ' + P.hsr + 'm 이상으로 ' + P.min_sec + '초 넘게 달린 장면이 없어요.'));
    for (const r of sel.fast_runs) {
      const b = el('button', 'run-btn'); b.type = 'button'; const s = el('span'); const st = el('strong', null, C.fmtTime(r.start / fps)); s.appendChild(st);
      s.appendChild(document.createTextNode(' · ' + (r.sprint ? '스프린트' : '고속 달리기') + ' ' + Math.round(r.distance_m) + ' m · ' + r.sec.toFixed(1) + '초 · 평균 ' + r.avg.toFixed(1) + ' m/s')); b.appendChild(s); b.appendChild(el('em', null, '장면 보기'));
      b.addEventListener('click', () => goScene(r.start - fps)); runs.appendChild(b);
    }
    // 속도 변화
    const sc = $('speedChart'); sc.textContent = ''; const v = sel.speed_1hz, n = Math.max(2, v.length), X = (i) => i / (n - 1) * 600, Y = (s) => 140 - Math.min(s, 9) / 9 * 130;
    for (const [val, name, col] of [[P.hsr, '고속 달리기 ' + P.hsr + ' m/s', '#B4520F'], [P.sprint, '스프린트 ' + P.sprint.toFixed(1) + ' m/s', '#7A1F0A']]) {
      sc.appendChild(svg('line', { x1: 0, y1: Y(val), x2: 600, y2: Y(val), stroke: col, 'stroke-width': 1.5, 'stroke-dasharray': '6 6' })); const t = svg('text', { x: 596, y: Y(val) - 4, 'text-anchor': 'end', 'font-size': 12, fill: col }); t.textContent = name; sc.appendChild(t);
    }
    let pts = []; const flush = () => { if (pts.length > 1) sc.appendChild(svg('polyline', { points: pts.join(' '), fill: 'none', stroke: '#17211C', 'stroke-width': 2.5, 'stroke-linejoin': 'round' })); pts = []; };
    v.forEach((s, i) => { if (s == null) flush(); else pts.push(X(i).toFixed(1) + ',' + Y(s).toFixed(1)); }); flush();
  }
  // 활동 구역 히트맵: 머문 위치를 1m 칸에 쌓고(프레임 수 = 시간) 둥글게 퍼뜨려 그린다. 색은 한 가지, 오래 머문 곳일수록 진하다
  const HEAT = [[255, 236, 214], [255, 200, 146], [255, 154, 77], [222, 111, 30], [180, 82, 15], [122, 31, 10]], HEAT_SIGMA = 2.5, HEAT_NEAR = 5;
  let heat = null;
  function heatColor(t) {      // 0..1 -> [r, g, b]
    const x = C.clamp(t, 0, 1) * (HEAT.length - 1), i = Math.min(HEAT.length - 2, Math.floor(x)), f = x - i;
    return [0, 1, 2].map(c => Math.round(HEAT[i][c] + (HEAT[i + 1][c] - HEAT[i][c]) * f));
  }
  function heatGrid(p) {
    const L = Math.ceil(MAP.L), W = Math.ceil(MAP.Wd), raw = new Float32Array(L * W); let n = 0;
    for (let i = 0; p.pos && i < p.n; i++) {
      const x = p.pos[i * 2]; if (x === C.NONE) continue; n++;
      const cx = Math.floor(x / 100 + MAP.L / 2), cy = Math.floor(p.pos[i * 2 + 1] / 100 + MAP.Wd / 2);
      if (cx >= 0 && cy >= 0 && cx < L && cy < W) raw[cy * L + cx]++;
    }
    const r = Math.ceil(HEAT_SIGMA * 3), ker = []; for (let d = -r; d <= r; d++) ker.push(Math.exp(-d * d / (2 * HEAT_SIGMA * HEAT_SIGMA)));
    const tmp = new Float32Array(L * W), out = new Float32Array(L * W);
    for (let y = 0; y < W; y++) for (let x = 0; x < L; x++) { let s = 0; for (let d = -r; d <= r; d++) { const q = x + d; if (q >= 0 && q < L) s += raw[y * L + q] * ker[d + r]; } tmp[y * L + x] = s; }
    for (let y = 0; y < W; y++) for (let x = 0; x < L; x++) { let s = 0; for (let d = -r; d <= r; d++) { const q = y + d; if (q >= 0 && q < W) s += tmp[q * L + x] * ker[d + r]; } out[y * L + x] = s; }
    let max = 0; for (const v of out) if (v > max) max = v;
    return { L, W, raw, out, max, n };
  }
  function drawHeat() {
    const cv = $('heat'); cv.height = Math.round(cv.width * MAP.Wd / MAP.L); heat = heatGrid(sel); $('heatTip').hidden = true;
    const ctx = cv.getContext('2d'); ctx.fillStyle = '#EAF1EC'; ctx.fillRect(0, 0, cv.width, cv.height);
    if (heat.max > 0) {
      const small = document.createElement('canvas'); small.width = heat.L; small.height = heat.W;
      const sctx = small.getContext('2d'), img = sctx.createImageData(heat.L, heat.W);
      for (let i = 0; i < heat.out.length; i++) { const t = heat.out[i] / heat.max, c = heatColor(t); img.data[i * 4] = c[0]; img.data[i * 4 + 1] = c[1]; img.data[i * 4 + 2] = c[2]; img.data[i * 4 + 3] = Math.round(255 * C.clamp(t / 0.06, 0, 1)); }
      sctx.putImageData(img, 0, 0); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(small, 0, 0, heat.L, heat.W, 0, 0, cv.width * heat.L / MAP.L, cv.height * heat.W / MAP.Wd);
    }
    const k = Math.min((cv.width - 4) / MAP.L, (cv.height - 4) / MAP.Wd);      // 경기장 선은 미니맵과 같은 그림을 이 캔버스 크기로
    pitchLines(ctx, 'rgba(23,33,28,.5)', Object.assign({}, MAP, { k, ox: (cv.width - MAP.L * k) / 2, oy: (cv.height - MAP.Wd * k) / 2 }));
    $('heatNote').textContent = heat.n ? '위치를 아는 ' + C.fmtTime(heat.n / fps) + ' 기준' : '위치 기록이 없어요';
  }
  const heatTip = (e) => {
    if (!heat || !heat.n) return; const cv = $('heat'), r = cv.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * MAP.L, y = (e.clientY - r.top) / r.height * MAP.Wd;
    let s = 0; for (let cy = Math.max(0, Math.floor(y - HEAT_NEAR)); cy <= Math.min(heat.W - 1, Math.floor(y + HEAT_NEAR)); cy++) for (let cx = Math.max(0, Math.floor(x - HEAT_NEAR)); cx <= Math.min(heat.L - 1, Math.floor(x + HEAT_NEAR)); cx++) if (Math.hypot(cx + 0.5 - x, cy + 0.5 - y) <= HEAT_NEAR) s += heat.raw[cy * heat.L + cx];
    const tip = $('heatTip'); tip.hidden = false; tip.textContent = '이 근처(반경 ' + HEAT_NEAR + 'm)에 머문 시간 ' + C.fmtTime(s / fps) + ' · ' + Math.round(s / heat.n * 100) + '%';
    tip.style.left = C.clamp(e.clientX - r.left, Math.min(110, r.width / 2), Math.max(r.width - 110, r.width / 2)) + 'px'; tip.style.top = Math.max(0, e.clientY - r.top - 40) + 'px';
  };
  $('heat').addEventListener('mousemove', heatTip); $('heat').addEventListener('click', heatTip);      // 휴대폰에서는 눌러서 본다
  $('heat').addEventListener('mouseleave', () => { $('heatTip').hidden = true; });
  $('adviceBtn').addEventListener('click', () => { if (currentAdvice && currentAdvice.frame != null) goScene(currentAdvice.frame); });

  // ---------- 화면 전환 ----------
  function setView(v) {
    const review = v === 'review'; $('viewReview').hidden = !review; $('viewReport').hidden = review;
    $('tabReview').classList.toggle('active', review); $('tabReport').classList.toggle('active', !review);
    if (review) draw(); else video.pause();
  }
  $('tabReview').addEventListener('click', () => setView('review')); $('tabReport').addEventListener('click', () => setView('report'));
  $('toReport').addEventListener('click', () => { setView('report'); window.scrollTo({ top: 0 }); });
  $('sourceSelect').addEventListener('change', (e) => setSource(e.target.value));
  window.addEventListener('resize', draw);

  setSource($('sourceSelect').value); schedule();
  window.TLApp = { select, setView, seekFrame, state: () => ({ source: src.key, selected: sel.id, frame }) };
};
