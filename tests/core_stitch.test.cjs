// 기록 잇기 계산 검사.  실행: node tests/core_stitch.test.cjs
const assert = require('assert');
const C = require('../web/core.js'), S = C.stitch;
// 기록 만들기: f0부터 n프레임, x는 프레임마다 dx씩 이동
const mk = (id, f0, n, x0, y0, dx) => { const box = []; for (let i = 0; i < n; i++) box.push(x0 + i * dx, y0, 20, 60); return { id, f0, n, box }; };
const tracks = [
  mk(1, 0, 100, 100, 400, 2),       // 나: 0~99
  mk(2, 110, 100, 320, 400, 2),     // 10프레임 뒤 같은 자리에서 이어짐: 나의 다음 조각
  mk(3, 105, 100, 1500, 700, 0),    // 멀리 있는 다른 선수
  mk(4, 0, 300, 180, 400, 0),       // 프레임 40 근처에서 나와 겹치는 선수
  mk(5, 0, 50, 0, 400, 2),          // 내 기록(6번)이 시작되기 전 구간
  mk(6, 55, 100, 110, 400, 2),
];
const byId = Object.fromEntries(tracks.map(t => [t.id, t]));
let parts = [{ track: 1, from: 0, to: 99 }];
// 후보: 이어지는 2번이 첫째, 멀리 있는 3번은 빠진다
let c = S.candidates(tracks, byId, parts, 1, 25);
assert.strictEqual(c[0].track, 2); assert.strictEqual(c[0].frame, 110); assert.ok(!c.some(x => x.track === 3));
// 끊기기 전부터 옆에 있던 7번은 더 가깝게 보여도 새로 나타난 2번보다 뒤다
const near = mk(7, 0, 300, 300, 400, 0), c7 = S.candidates(tracks.concat([near]), Object.assign({ 7: near }, byId), parts, 1, 25);
assert.strictEqual(c7[0].track, 2); assert.ok(!c7[0].existed); assert.ok(c7.find(x => x.track === 7).existed); assert.ok(c7.findIndex(x => x.track === 7) > 0);
// 팀이 다른 기록은 조금 더 가까워도 같은 팀 기록보다 뒤다. 팀을 모르면(-1, 없음) 순서를 바꾸지 않는다
const rival = Object.assign(mk(8, 108, 100, 318, 400, 2), { team: 1 }), withTeam = (t, team) => Object.assign({}, t, { team });
const tt = tracks.map(t => withTeam(t, t.id <= 2 ? 0 : -1)).concat([rival]), bt = Object.fromEntries(tt.map(t => [t.id, t])), c8 = S.candidates(tt, bt, parts, 1, 25);
assert.strictEqual(c8[0].track, 2); assert.ok(!c8[0].otherTeam); assert.ok(c8.find(x => x.track === 8).otherTeam);
const noTeam = tracks.concat([Object.assign({}, rival, { team: undefined })]), cn = S.candidates(noTeam, Object.fromEntries(noTeam.map(t => [t.id, t])), parts, 1, 25);
assert.strictEqual(cn[0].track, 8); assert.ok(!cn[0].otherTeam);
// 잇기
parts = S.continueFrom(parts, byId, c[0].frame, 2);
assert.deepStrictEqual(parts, [{ track: 1, from: 0, to: 99 }, { track: 2, from: 110, to: 209 }]);
assert.deepStrictEqual(S.range(parts), [0, 209]);
assert.strictEqual(S.chainBox(parts, byId, 50).track, 1); assert.strictEqual(S.chainBox(parts, byId, 105), null); assert.strictEqual(S.chainBox(parts, byId, 150).track, 2);
// 자르기: 150부터 내가 아니다
assert.deepStrictEqual(S.cut(parts, 150), [{ track: 1, from: 0, to: 99 }, { track: 2, from: 110, to: 149 }]);
assert.deepStrictEqual(S.cut(parts, 105), [{ track: 1, from: 0, to: 99 }]);
// 중간부터 다른 기록으로 바꾸기: 60부터 4번
assert.deepStrictEqual(S.continueFrom(parts, byId, 60, 4), [{ track: 1, from: 0, to: 59 }, { track: 4, from: 60, to: 299 }]);
// 겹친 곳: 1번이 x=180 근처(프레임 40 앞뒤)를 지날 때 4번과 겹친다
const cr = S.crossings(tracks, byId, [{ track: 1, from: 0, to: 99 }], 0.2, 25);
assert.strictEqual(cr.length, 1); assert.ok(cr[0].start <= 40 && cr[0].end >= 40 && cr[0].start > 25 && cr[0].end < 55);
// 앞쪽 후보와 앞에 붙이기
const p6 = [{ track: 6, from: 55, to: 154 }]; c = S.candidates(tracks, byId, p6, -1, 25);
assert.strictEqual(c[0].track, 5); assert.strictEqual(c[0].frame, 49);
assert.deepStrictEqual(S.prepend(p6, byId, 5), [{ track: 5, from: 0, to: 49 }, { track: 6, from: 55, to: 154 }]);
// 이음매 맞추기: 나는 오른쪽으로 달리고(프레임마다 2px) 다른 선수는 x=290에 서 있다. 프레임 95에 엇갈리고, 기록은 프레임 100에서 뒤바뀐다.
// 8번 = 나(0~99) 뒤 다른 선수, 9번 = 다른 선수(0~99) 뒤 나
const cross = (id, mine) => { const box = []; for (let i = 0; i < 200; i++) { const me = (i < 100) === mine, x = me ? 100 + i * 2 : 290; box.push(x, 400, 20, 60); } return { id, f0: 0, n: 200, box }; };
const sw = { 8: cross(8, true), 9: cross(9, false) }, whole = [{ track: 8, from: 0, to: 199 }];
for (const f of [85, 100, 112]) {       // 일찍 눌러도, 늦게 눌러도 이음매는 100으로 간다
  const h = S.handover(S.cut(whole, f), sw, f, 9, 25), d = S.handover(whole, sw, f, 9, 25);
  assert.deepStrictEqual(h.parts, [{ track: 8, from: 0, to: 99 }, { track: 9, from: 100, to: 199 }]); assert.strictEqual(h.frame, 100); assert.strictEqual(h.moved, 100 - f);
  assert.deepStrictEqual(d.parts, h.parts);      // 자르지 않고 바로 자기 박스를 눌러도 같다
}
// 너무 멀리서 누르면(1.5초 밖) 옮기지 않는다. 자른 뒤 한참 지나 고르면 자른 곳 뒤로는 앞 기록을 늘리지 않는다
assert.strictEqual(S.handover(whole, sw, 180, 9, 25).frame, 180);
assert.deepStrictEqual(S.handover(S.cut(whole, 80), sw, 105, 9, 25).parts, [{ track: 8, from: 0, to: 79 }, { track: 9, from: 105, to: 199 }]);
// 끊긴 뒤 새로 나타난 기록을 잇는 것은 그대로다
assert.deepStrictEqual(S.handover([{ track: 1, from: 0, to: 99 }], byId, 110, 2, 25).parts, [{ track: 1, from: 0, to: 99 }, { track: 2, from: 110, to: 209 }]);
// 뒤에 이어 둔 기록 되살리기: 나 = 8번(0~99) → 9번(100~199) → 다시 8번. 9번은 199에서 끝나고 그때 8번이 바로 옆에 있다
const back = { 8: { id: 8, f0: 0, n: 400, box: [] }, 9: sw[9] };
for (let i = 0; i < 400; i++) { const me = i < 100 || i >= 200, x = me ? 100 + i * 2 : 290; back[8].box.push(x, 400, 20, 60); }
const all = [{ track: 8, from: 0, to: 399 }], hb = S.handover(all, back, 104, 9, 25);
assert.deepStrictEqual(hb.parts, [{ track: 8, from: 0, to: 99 }, { track: 9, from: 100, to: 199 }, { track: 8, from: 200, to: 399 }]); assert.strictEqual(hb.restored, 200);
// 끝나는 자리에서 멀리 있으면 되살리지 않는다(8번이 그때 다른 곳에 있는 다른 선수)
const far = { 8: { id: 8, f0: 0, n: 400, box: back[8].box.map((v, i) => (i % 4 === 0 && i / 4 >= 200 ? v + 900 : v)) }, 9: sw[9] }, hf = S.handover(all, far, 104, 9, 25);
assert.deepStrictEqual(hf.parts, [{ track: 8, from: 0, to: 99 }, { track: 9, from: 100, to: 199 }]); assert.strictEqual(hf.restored, null);
// 끝까지 가는 기록으로 갈아타면 되살릴 것이 없다
assert.strictEqual(S.handover(whole, sw, 104, 9, 25).restored, null);
console.log('core_stitch: 통과');
