// FootballMaster — 경기장 맞추기: 경기장 그림에서 점(또는 선)을 고르고, 영상에서 그 위치를 찍는다.
(async function () {
  'use strict';
  const $ = (id) => document.getElementById(id), NS = 'http://www.w3.org/2000/svg';
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const svg = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
  const fail = (t) => { $('loadError').hidden = false; $('loadError').textContent = t; };
  const id = new URLSearchParams(location.search).get('v');
  if (!id) return fail('영상이 지정되지 않았어요. 영상 목록에서 다시 열어 주세요.');
  const api = '/api/videos/' + encodeURIComponent(id) + '/calibration';
  $('linkWatch').href = 'watch.html?v=' + encodeURIComponent(id);
  let info;
  try { const r = await fetch(api); info = await r.json(); if (!r.ok) return fail(info.error || '영상 정보를 읽지 못했어요.'); } catch (e) { return fail('서버에 연결하지 못했어요.'); }
  const W = info.video.width, H = info.video.height, fps = info.video.fps, t0 = info.video.t0 || 0;
  let lmById = Object.fromEntries(info.landmarks.map(l => [l.id, l])), lineById = Object.fromEntries(info.lines.map(l => [l.id, l]));
  const done = (info.job || {}).state === 'done';
  if (window.TLFlow) TLFlow.set(2, done ? 5 : 3);
  $('nextBtn').href = (done ? 'watch.html' : 'settings.html') + '?v=' + encodeURIComponent(id); $('nextBtn').textContent = done ? '복기 화면으로' : '다음: 분석 설정';
  $('skipLink').href = 'settings.html?v=' + encodeURIComponent(id); $('skipLink').hidden = done; $('nextBtn').hidden = !info.saved; $('linkWatch').hidden = !done;
  const GOOD = { plane: 6, lens: 13 };     // 이만큼 찍기를 권한다(최소는 서버가 알려 주는 min_points)
  const BAD_M = 2.0;                        // 이보다 크게 어긋난 점은 다시 찍으라고 표시

  // ---- 상태 ----
  // points: {key, kind: 'point' | 'line', ref: 점 또는 선의 id, img: [x, y]}
  let points = [], seq = 0, target = null, selected = null, result = null, pendingFit = 0, dirty = false;
  const view = $('view'), ctx = view.getContext('2d'), video = $('video');
  const fit = Math.min(view.width / W, view.height / H); let scale = fit, cx = W / 2, cy = H / 2;
  if (info.saved) {
    for (const p of info.saved.points) {
      if (p.id && lmById[p.id]) points.push({ key: ++seq, kind: 'point', ref: p.id, img: p.img });
      else if (p.line_id && lineById[p.line_id]) points.push({ key: ++seq, kind: 'line', ref: p.line_id, img: p.img });
    }
    result = { overlay: info.saved.overlay, residual_m: info.saved.residual_m, point_errors_m: [], saved: true };
  }
  $('lens').checked = (info.saved ? info.saved.model : info.default_model) === 'lens';
  const model = () => $('lens').checked ? 'lens' : 'plane';
  const known = () => points.filter(p => p.kind === 'point').length;
  // 휴대폰(특히 아이폰)은 틀지 않은 영상에서 장면을 꺼내 그리지 못한다(검은 화면): 손가락으로 쓰는 기기는 영상을 받지 않고 서버가 주는 멈춘 장면(그림)을 쓴다
  const STILL = !!(window.matchMedia && matchMedia('(pointer: coarse)').matches) || /[?&]still=1/.test(location.search);
  const lastFrame = Math.max(0, (info.video.frames || 1) - 1);
  let pic = null, picFrame = 0, picWant = -1, picTimer = 0, picNote = '';
  function loadStill(n) {
    n = Math.max(0, Math.min(lastFrame, Math.round(n))); if (n === picWant) return; picWant = n;
    const im = new Image();
    im.onload = () => { if (picWant !== n) return; pic = im; picFrame = n; picNote = ''; draw(); };
    im.onerror = () => { if (picWant !== n) return; picWant = -1; picNote = '장면을 불러오지 못했어요. 장면 막대를 다시 움직여 주세요.'; draw(); };
    picNote = '장면을 불러오는 중이에요…'; draw();
    im.src = '/media/' + encodeURIComponent(id) + '/frame/' + n + '.jpg';
  }
  const curFrame = () => STILL ? picFrame : Math.max(0, Math.round((video.currentTime - t0) * fps));
  const body = (save) => ({ model: model(), save, frame: curFrame(), points: points.map(p => p.kind === 'point' ? { id: p.ref, img: p.img, pitch: lmById[p.ref].pitch } : { line_id: p.ref, img: p.img, line: { axis: lineById[p.ref].axis, value: lineById[p.ref].value } }) });

  // ---- 경기장 그림 ----
  const pitchSvg = $('pitch'), L = info.pitch.length, Wd = info.pitch.width, M = 5;
  pitchSvg.setAttribute('viewBox', [-L / 2 - M, -Wd / 2 - M, L + 2 * M, Wd + 2 * M].join(' '));
  function drawPitch() {
  pitchSvg.textContent = '';
  for (const s of info.shapes) pitchSvg.appendChild(svg('polyline', { class: 'ln', points: s.map(p => p.join(',')).join(' ') }));
  for (const l of info.lines) {
    const a = l.axis === 'y' ? [l.span[0], l.value, l.span[1], l.value] : [l.value, l.span[0], l.value, l.span[1]];
    const e = svg('line', { class: 'hit-line', x1: a[0], y1: a[1], x2: a[2], y2: a[3], 'data-line': l.id }); e.appendChild(svg('title', {})).textContent = l.name + ' 위의 아무 곳';
    e.addEventListener('click', () => setTarget({ kind: 'line', ref: l.id })); pitchSvg.appendChild(e);
  }
  for (const l of info.landmarks) {
    const dot = svg('circle', { class: 'lm', cx: l.pitch[0], cy: l.pitch[1], r: 1.5, 'data-lm': l.id }), hit = svg('circle', { class: 'lm-hit', cx: l.pitch[0], cy: l.pitch[1], r: 3.2 });
    hit.appendChild(svg('title', {})).textContent = l.name; hit.addEventListener('click', () => setTarget({ kind: 'point', ref: l.id }));
    pitchSvg.appendChild(dot); pitchSvg.appendChild(hit);
  }
  }
  drawPitch();

  // ---- 경기장 라인 크기(작은 경기장) ----
  const MARKS = ['circle', 'pen_depth', 'pen_width', 'goal_depth', 'goal_width'];
  const isStd = () => MARKS.every(k => +info.pitch.marks[k] === +info.standard_marks[k]);
  function showMarks() { for (const k of MARKS) $('mk_' + k).value = info.pitch.marks[k]; $('marksNote').textContent = isStd() ? '11인제 규격이에요. 작은 경기장이면 실제 크기를 넣어 주세요.' : '이 경기장에 맞춘 크기예요.'; }
  async function applyMarks(marks) {
    $('marksMsg').textContent = '적용하는 중이에요.';
    try {
      const r = await fetch('/api/videos/' + encodeURIComponent(id) + '/pitch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ marks }) }), j = await r.json();
      if (!r.ok) throw new Error(j.error || r.status);
      Object.assign(info, j); lmById = Object.fromEntries(info.landmarks.map(l => [l.id, l])); lineById = Object.fromEntries(info.lines.map(l => [l.id, l]));
      points = points.filter(p => p.kind === 'line' || lmById[p.ref]);      // 없어진 점(페널티 아크 끝 등)은 뺀다
      drawPitch(); showMarks(); $('marksMsg').textContent = '적용했어요. 점의 위치가 바뀌었으니 다시 저장해 주세요.'; changed();
    } catch (e) { $('marksMsg').textContent = '적용하지 못했어요: ' + e.message; }
  }
  $('marksApply').addEventListener('click', () => applyMarks(Object.fromEntries(MARKS.map(k => [k, $('mk_' + k).value]))));
  $('marksStd').addEventListener('click', () => applyMarks({}));
  $('marksBox').open = info.kind === 'phone' || !isStd(); showMarks();
  function setTarget(t) { target = t; selected = null; refresh(); }
  function nextTarget() {       // 점을 찍은 뒤 다음에 찍을 점을 미리 골라 둔다: 아직 안 찍은 점 중 방금 찍은 점에서 가까운 것
    if (!target || target.kind !== 'point') return;
    const cur = lmById[target.ref].pitch, done = new Set(points.filter(p => p.kind === 'point').map(p => p.ref));
    const rest = info.landmarks.filter(l => !done.has(l.id)).sort((a, b) => Math.hypot(a.pitch[0] - cur[0], a.pitch[1] - cur[1]) - Math.hypot(b.pitch[0] - cur[0], b.pitch[1] - cur[1]));
    target = rest.length ? { kind: 'point', ref: rest[0].id } : null;
  }

  // ---- 맞추기 ----
  async function refit() {
    const min = info.min_points[model()], ticket = ++pendingFit;
    if (known() < min) { result = null; return refresh(); }
    try {
      const r = await fetch(api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body(false)) }), j = await r.json();
      if (ticket !== pendingFit) return;       // 그사이 점이 바뀌었으면 버린다
      result = r.ok ? j : { error: j.error || '맞추지 못했어요.' };
    } catch (e) { if (ticket === pendingFit) result = { error: '서버에 연결하지 못했어요.' }; }
    refresh();
  }
  function changed() { dirty = true; $('saveMsg').textContent = ''; refresh(); refit(); }

  // ---- 화면 갱신 ----
  function refresh() {
    const min = info.min_points[model()], good = GOOD[model()], n = known(), nl = points.length - n, donePts = new Set(points.filter(p => p.kind === 'point').map(p => p.ref)), lineHas = new Set(points.filter(p => p.kind === 'line').map(p => p.ref));
    pitchSvg.querySelectorAll('.lm').forEach(e => { const k = e.getAttribute('data-lm'); e.setAttribute('class', 'lm' + (donePts.has(k) ? ' done' : '') + (target && target.kind === 'point' && target.ref === k ? ' active' : '')); });
    pitchSvg.querySelectorAll('.hit-line').forEach(e => { const k = e.getAttribute('data-line'); e.setAttribute('class', 'hit-line' + (lineHas.has(k) ? ' has' : '') + (target && target.kind === 'line' && target.ref === k ? ' active' : '')); });
    $('target').textContent = !target ? '경기장 그림에서 영상에 보이는 점을 하나 눌러 주세요. 선을 누르면 그 선 위의 아무 곳이나 여러 번 찍을 수 있어요.'
      : target.kind === 'point' ? '"' + lmById[target.ref].name + '"을(를) 영상에서 찍어 주세요.' + (donePts.has(target.ref) ? ' (이미 찍은 점: 다시 찍으면 옮겨집니다)' : '')
      : '"' + lineById[target.ref].name + '" 위의 아무 곳이나 찍어 주세요. 여러 번 찍을수록 좋아요.';
    $('counts').textContent = '점 ' + n + '개' + (nl ? ' · 선 위 ' + nl + '개' : '');
    const st = $('status');
    if (n < min) st.textContent = '선이 만나는 점을 ' + (min - n) + '개 더 찍으면 맞춰 볼 수 있어요. (' + good + '개 이상을 권해요)';
    else if (!result) st.textContent = '맞추는 중이에요.';
    else if (result.error) st.textContent = result.error;
    // 결과는 한 줄로: 찍은 점들이 서로 맞는지만 말하고, 맞지 않는 점만 따로 보여 준다(12/7 사용자 요청. 점마다의 수치는 접어 둔다)
    const errs = result && !result.error && result.point_errors_m && result.point_errors_m.length === points.length ? result.point_errors_m : null;
    const nameOf = (p) => p.kind === 'point' ? lmById[p.ref].name : lineById[p.ref].name + ' 위';
    const goTo = (p) => { selected = p.key; target = null; cx = p.img[0]; cy = p.img[1]; if (scale < 1) scale = 1; refresh(); };
    const bad = errs ? points.filter((p, i) => errs[i] > BAD_M) : [], fitted = n >= min && result && !result.error;
    const off = fitted && (bad.length > 0 || (!errs && result.residual_m.max > BAD_M));      // 저장된 결과를 불러온 직후에는 점마다의 값이 없어 최댓값으로 본다
    st.classList.toggle('cal-ok', !!fitted && !off); st.classList.toggle('cal-warn', !!off);
    if (fitted) st.textContent = bad.length ? '점 ' + bad.length + '개가 나머지 점들과 맞지 않아요. 눌러서 다시 찍거나 지워 주세요.' : off ? '일부 점이 나머지 점들과 맞지 않아요. 점을 다시 확인해 주세요.'
      : '잘 맞아요. 영상 위의 노란 선이 실제 선과 겹치면 저장하세요.' + (n < good ? ' 점을 ' + good + '개까지 찍으면 더 정확해져요.' : '');
    const bl = $('badList'); bl.textContent = '';
    for (const p of bad) { const li = el('li'), b = el('button', 'link-btn', nameOf(p)); b.type = 'button'; b.addEventListener('click', () => goTo(p)); li.appendChild(b); bl.appendChild(li); }
    $('allPoints').hidden = !points.length;
    const list = $('pointList'); list.textContent = '';
    points.forEach((p, i) => {
      const err = errs ? errs[i] : null;
      const li = el('li', (err != null && err > BAD_M ? 'bad ' : '') + (selected === p.key ? 'sel' : '')), b = el('button', 'link-btn', nameOf(p));
      b.type = 'button'; b.addEventListener('click', () => goTo(p));
      li.appendChild(b); if (err != null) li.appendChild(document.createTextNode(' · ' + err.toFixed(2) + 'm')); list.appendChild(li);
    });
    $('delBtn').disabled = selected == null; $('clearBtn').disabled = !points.length;
    $('saveBtn').disabled = !(dirty && result && !result.error && n >= min);
    draw();
  }

  // ---- 영상 그리기 ----
  const toView = (p) => [(p[0] - cx) * scale + view.width / 2, (p[1] - cy) * scale + view.height / 2];
  const toVideo = (x, y) => [(x - view.width / 2) / scale + cx, (y - view.height / 2) / scale + cy];
  function clampView() { scale = Math.min(8, Math.max(fit, scale)); const hw = view.width / 2 / scale, hh = view.height / 2 / scale; cx = hw >= W / 2 ? W / 2 : Math.min(W - hw, Math.max(hw, cx)); cy = hh >= H / 2 ? H / 2 : Math.min(H - hh, Math.max(hh, cy)); }
  function draw() {
    clampView(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#1b2a22'; ctx.fillRect(0, 0, view.width, view.height);
    ctx.setTransform(scale, 0, 0, scale, view.width / 2 - cx * scale, view.height / 2 - cy * scale); ctx.imageSmoothingEnabled = scale < 2;
    try { if (STILL) { if (pic) ctx.drawImage(pic, 0, 0, W, H); } else if (video.readyState >= 2) ctx.drawImage(video, 0, 0, W, H); } catch (e) { /* 영상 준비 전 */ }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (STILL && picNote) {
      ctx.font = '600 ' + Math.round(view.width / 34) + 'px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const tw = ctx.measureText(picNote).width + view.width / 20, th = view.width / 16, ty = pic ? th : view.height / 2;
      ctx.fillStyle = 'rgba(27,42,34,.78)'; ctx.fillRect(view.width / 2 - tw / 2, ty - th / 2, tw, th); ctx.fillStyle = '#fff'; ctx.fillText(picNote, view.width / 2, ty);
      ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
    }
    if (result && result.overlay && $('showLines').checked) {
      ctx.strokeStyle = '#FFE600'; ctx.lineWidth = 2; ctx.globalAlpha = 0.9;
      for (const line of result.overlay) { ctx.beginPath(); line.forEach((p, i) => { const q = toView(p); if (i) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); }); ctx.stroke(); }
      ctx.globalAlpha = 1;
    }
    points.forEach((p, i) => {
      const q = toView(p.img), sel = selected === p.key, err = result && result.point_errors_m && result.point_errors_m.length === points.length ? result.point_errors_m[i] : null;
      ctx.strokeStyle = sel ? '#F28C38' : err != null && err > BAD_M ? '#FF5A5A' : p.kind === 'point' ? '#7BE0A0' : '#9AD0FF'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(q[0], q[1], 9, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(q[0] - 14, q[1]); ctx.lineTo(q[0] - 3, q[1]); ctx.moveTo(q[0] + 3, q[1]); ctx.lineTo(q[0] + 14, q[1]); ctx.moveTo(q[0], q[1] - 14); ctx.lineTo(q[0], q[1] - 3); ctx.moveTo(q[0], q[1] + 3); ctx.lineTo(q[0], q[1] + 14); ctx.stroke();
    });
  }

  // ---- 조작 ----
  const evPos = (e) => { const r = view.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * view.width, (e.clientY - r.top) / r.height * view.height]; };
  function zoomAt(x, y, k) { const before = toVideo(x, y); scale = Math.min(8, Math.max(fit, scale * k)); cx = before[0] - (x - view.width / 2) / scale; cy = before[1] - (y - view.height / 2) / scale; draw(); }
  view.addEventListener('wheel', (e) => { e.preventDefault(); const p = evPos(e); zoomAt(p[0], p[1], e.deltaY < 0 ? 1.25 : 0.8); }, { passive: false });
  let drag = null, pinch = null; const fingers = new Map();      // 휴대폰: 한 손가락으로 끌고, 두 손가락으로 확대·축소
  const TOUCH = window.matchMedia && matchMedia('(pointer: coarse)').matches;
  if (TOUCH) { $('viewHelp').textContent = '두 손가락: 확대·축소 · 끌기: 이동 · 누르기: 점 찍기'; $('viewNote').textContent = '선이 잘 보이는 장면을 고르고, 두 손가락으로 크게 확대해서 선이 만나는 곳의 한가운데를 눌러 주세요.'; }
  const gap = () => { const [a, b] = [...fingers.values()]; return [Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; };
  view.addEventListener('pointerdown', (e) => {
    fingers.set(e.pointerId, evPos(e)); try { view.setPointerCapture(e.pointerId); } catch (err) { /* 이미 떼어진 손가락 */ }
    if (fingers.size === 1) drag = { start: evPos(e), cx, cy, moved: false };
    else if (fingers.size === 2) { pinch = { d: gap()[0], scale }; drag = null; }
  });
  view.addEventListener('pointermove', (e) => {
    if (fingers.has(e.pointerId)) fingers.set(e.pointerId, evPos(e));
    if (pinch && fingers.size >= 2) { const [d, mx, my] = gap(); zoomAt(mx, my, pinch.scale * d / pinch.d / scale); return; }
    if (!drag) return; const p = evPos(e), dx = p[0] - drag.start[0], dy = p[1] - drag.start[1]; if (Math.hypot(dx, dy) > (e.pointerType === 'touch' ? 10 * view.width / view.getBoundingClientRect().width : 5)) drag.moved = true; if (drag.moved) { cx = drag.cx - dx / scale; cy = drag.cy - dy / scale; draw(); }
  });
  view.addEventListener('pointercancel', (e) => { fingers.delete(e.pointerId); drag = null; if (fingers.size < 2) pinch = null; });
  view.addEventListener('pointerup', (e) => {
    fingers.delete(e.pointerId);
    if (pinch) { if (fingers.size < 2) pinch = null; drag = null; return; }      // 확대하던 손가락을 뗀 것은 점 찍기가 아니다
    const d = drag; drag = null; if (!d || d.moved) return;
    const p = evPos(e), v = toVideo(p[0], p[1]), reach = Math.max(12, (e.pointerType === 'touch' ? 20 : 0) * view.width / view.getBoundingClientRect().width);
    const near = points.find(q => { const s = toView(q.img); return Math.hypot(s[0] - p[0], s[1] - p[1]) < reach; });
    if (near && !target) { selected = near.key; return refresh(); }                    // 찍은 점 고르기
    if (!target) { $('target').textContent = '먼저 경기장 그림에서 어느 점인지 골라 주세요.'; return; }
    if (v[0] < 0 || v[1] < 0 || v[0] > W || v[1] > H) return;
    const img = [Math.round(v[0] * 10) / 10, Math.round(v[1] * 10) / 10];
    if (target.kind === 'point') { points = points.filter(q => !(q.kind === 'point' && q.ref === target.ref)); const np = { key: ++seq, kind: 'point', ref: target.ref, img }; points.push(np); selected = np.key; nextTarget(); }
    else { const np = { key: ++seq, kind: 'line', ref: target.ref, img }; points.push(np); selected = np.key; }
    changed();
  });
  window.addEventListener('keydown', (e) => {
    if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
    const p = points.find(q => q.key === selected); if (!p) return;
    const step = e.shiftKey ? 5 : 1, d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (d) { e.preventDefault(); p.img = [p.img[0] + d[0], p.img[1] + d[1]]; changed(); }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); points = points.filter(q => q.key !== selected); selected = null; changed(); }
  });
  $('zoomIn').addEventListener('click', () => zoomAt(view.width / 2, view.height / 2, 1.5));
  $('zoomOut').addEventListener('click', () => zoomAt(view.width / 2, view.height / 2, 1 / 1.5));
  $('zoomFit').addEventListener('click', () => { scale = fit; draw(); });
  $('showLines').addEventListener('change', draw);
  $('lens').addEventListener('change', changed);
  $('delBtn').addEventListener('click', () => { points = points.filter(q => q.key !== selected); selected = null; changed(); });
  $('clearBtn').addEventListener('click', () => { points = []; selected = null; result = null; changed(); });
  $('time').addEventListener('input', () => {
    if (STILL) { const n = ($('time').value / 1000) * lastFrame; clearTimeout(picTimer); picTimer = setTimeout(() => loadStill(n), 250); }
    else if (video.duration) video.currentTime = t0 + ($('time').value / 1000) * Math.max(0, video.duration - t0 - 0.1);
    if (points.length) $('saveMsg').textContent = '장면을 바꿨어요. 카메라가 움직이는 영상이면 이 장면에서 점을 다시 찍어 주세요.';
  });
  $('saveBtn').addEventListener('click', async () => {
    $('saveBtn').disabled = true; $('saveMsg').textContent = '저장하고 거리·속도를 다시 계산하는 중이에요.';
    try {
      const r = await fetch(api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body(true)) }), j = await r.json();
      if (!r.ok) throw new Error(j.error || r.status);
      result = j; dirty = false; $('saveMsg').textContent = done ? '저장했어요. 복기 화면에 미니맵과 리포트가 열립니다.' : '저장했어요. 다음 단계에서 분석을 시작하세요.'; $('nextBtn').hidden = false; refresh();
    } catch (e) { $('saveMsg').textContent = '저장하지 못했어요: ' + e.message; $('saveBtn').disabled = false; }
  });
  const startFrame = info.saved ? info.saved.frame || 0 : 0;
  if (STILL) { $('time').value = Math.round(1000 * startFrame / Math.max(1, lastFrame)); loadStill(startFrame); }
  else {
    video.addEventListener('loadeddata', () => { video.currentTime = t0 + (startFrame + 0.5) / fps; $('time').value = Math.round(1000 * startFrame / Math.max(1, info.video.frames)); }); video.addEventListener('seeked', draw);
    video.addEventListener('error', () => fail('영상 파일을 열지 못했어요.'));
    video.src = info.video.url;
  }
  window.TLCal = { state: () => ({ points, target, selected, result, scale, cx, cy, model: model(), dirty }), setTarget, toView, zoomAt };
  refresh(); if (points.length) refit().then(() => { dirty = false; refresh(); });
})();
