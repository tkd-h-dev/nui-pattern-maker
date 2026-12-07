"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { computePattern, armholeArc, sleeveCapArc, polyLen } = require("../src/pattern.js");

const M = { chest: 32, length: 11, neck: 20, arm: 11, sleeveLength: 6, easePct: 10 };

test("身頃は前後同形の1パーツだけ（前身頃／後身頃に分かれない）", () => {
  const r = computePattern(M);
  const bodies = r.pieces.filter((p) => p.id === "body");
  assert.equal(bodies.length, 1);
  assert.match(bodies[0].count, /2枚/);
  assert.equal(r.pieces.length, 2); // 身頃 + 袖
});

test("袖は別パーツ（セットイン）で出る", () => {
  const r = computePattern(M);
  assert.ok(r.pieces.some((p) => p.id === "sleeve"));
});

test("袖ぐりは身体の中心側へ凹む（両端は脇の辺上、中央が最も中心側）", () => {
  const { depth, scoop } = computePattern(M).armhole;
  const arc = armholeArc(depth, scoop);
  // 両端は脇の辺上（x=0）
  assert.ok(Math.abs(arc[0].x) < 1e-9);
  assert.ok(Math.abs(arc[arc.length - 1].x) < 1e-9);
  // 途中の点はすべて中心側（x>0）へ食い込み、最深点はほぼ scoop で中央の高さ
  const maxPt = arc.reduce((a, b) => (b.x > a.x ? b : a));
  assert.ok(maxPt.x > 1, `凹みが浅すぎる: ${maxPt.x}`);
  assert.ok(Math.abs(maxPt.x - scoop) < 0.01, `最深点 ${maxPt.x} != scoop ${scoop}`);
  assert.ok(Math.abs(maxPt.y - depth / 2) < depth / 10, "最深点は袖ぐりの中央の高さ付近");
  // 旧版の1/4楕円と違い、直線（弦）より中心側にあること
  for (const p of arc.slice(1, -1)) assert.ok(p.x > 0);
});

test("身頃に描かれた袖ぐりも中心側へ凹んでいる", () => {
  const r = computePattern(M);
  const body = r.pieces.find((p) => p.id === "body");
  // 左袖ぐり区間: 裾の左端の直後〜左肩点の手前。中心側 = 身頃中心方向
  // 左脇の辺は x=0、凹み点は x>0 にあるはず
  const leftArcPts = body.pts.filter(
    (p) => p.x > 0 && p.x < r.armhole.scoop + 0.01 && p.y > r.slope && p.y < r.slope + r.armhole.depth
  );
  assert.ok(leftArcPts.length > 5, "左袖ぐりの凹み点が見つからない");
});

test("袖山の長さ = 袖ぐり1周の長さ（縫い合わせが合う）", () => {
  for (const size of [M, { chest: 24, length: 8, neck: 16, arm: 8, sleeveLength: 4.5, easePct: 10 },
                      { chest: 44, length: 15, neck: 26, arm: 14, sleeveLength: 8.5, easePct: 5 }]) {
    const r = computePattern(size);
    assert.ok(r.lengths.capDiff < 0.05, `差が大きすぎる: ${r.lengths.capDiff}cm`);
  }
});

test("ゆとりが寸法に反映される", () => {
  const r = computePattern({ ...M, easePct: 10 });
  assert.ok(Math.abs(r.Be - 32 * 1.1) < 1e-9);
  assert.ok(Math.abs(r.Ae - 11 * 1.1) < 1e-9);
});

test("縫い代ONで裁ち切り線が仕上がり線より外側に広がる / OFFでは付かない", () => {
  const on = computePattern({ ...M, seamOn: true, seamAllowance: 0.7 });
  const off = computePattern({ ...M, seamOn: false });
  for (const p of on.pieces) assert.ok(p.cutPts, "縫い代ONなのに cutPts がない");
  for (const p of off.pieces) assert.equal(p.cutPts, null);
  const bOn = on.pieces[0].bb, bOff = off.pieces[0].bb;
  assert.ok(Math.abs((bOn.w - bOff.w) - 1.4) < 0.35, `幅の増え方が想定外: ${bOn.w - bOff.w}`);
});

test("身頃の輪郭が自己交差しない（首ぐりの向き含む）", () => {
  const r = computePattern(M);
  const pts = r.pieces.find((p) => p.id === "body").pts;
  const seg = (a, b, c, d) => {
    const d1 = (d.x - c.x) * (a.y - c.y) - (d.y - c.y) * (a.x - c.x);
    const d2 = (d.x - c.x) * (b.y - c.y) - (d.y - c.y) * (b.x - c.x);
    const d3 = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    const d4 = (b.x - a.x) * (d.y - a.y) - (b.y - a.y) * (d.x - a.x);
    return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
  };
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (Math.abs(i - j) <= 1 || (i === 0 && j === n - 1)) continue;
      assert.ok(!seg(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n]), `辺 ${i} と ${j} が交差`);
    }
  }
  // 首ぐりの最下点（中心・深さ neckD）が輪郭に含まれる
  const scoopPt = pts.reduce((a, b) => (Math.abs(b.x - r.Wb / 2) < Math.abs(a.x - r.Wb / 2) ? b : a));
  assert.ok(Math.abs(scoopPt.y - r.neckD) < 0.05, `首ぐり最下点 y=${scoopPt.y} != ${r.neckD}`);
});

test("袖山は半楕円ではなくベル型（変曲点があり、頂点が平らで、端部は垂直）", () => {
  const W = 12, H = 3.6;
  const pts = sleeveCapArc(W, H);
  const topIdx = pts.reduce((a, p, i) => (p.y < pts[a].y ? i : a), 0);
  assert.ok(Math.abs(pts[topIdx].x - W / 2) < 0.01, "頂点は中央");
  assert.ok(Math.abs(pts[topIdx].y) < 1e-9, "頂点が山の一番上");
  // 右半分で曲率の符号が変わる（変曲点がある）こと
  const right = pts.slice(topIdx);
  let signChanges = 0, prevSign = 0;
  for (let i = 1; i < right.length - 1; i++) {
    const a = right[i - 1], b = right[i], c = right[i + 1];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    const s = Math.sign(cross);
    if (s !== 0 && prevSign !== 0 && s !== prevSign) signChanges++;
    if (s !== 0) prevSign = s;
  }
  assert.ok(signChanges >= 1, "変曲点がない（半楕円状のまま）");
  // 頂点付近は平ら: 頂点直後の区間は縦より横の動きが大きい
  const nearTop = right[2];
  assert.ok(Math.abs(nearTop.y - right[0].y) < Math.abs(nearTop.x - right[0].x), "頂点付近が丸すぎる");
  // 端部はほぼ垂直: 最後の区間は横より縦の動きが大きい
  const last = right[right.length - 1], secondLast = right[right.length - 3];
  assert.ok(Math.abs(last.x - secondLast.x) < Math.abs(last.y - secondLast.y), "端部が垂直に落ちていない");
  // 半楕円との違い: 半楕円は脇側で急に立ち上がる（中間点でもう頂上近くまで上がる）。
  // ベル型は中間点ではまだ低く、なだらかに上がる（正規分布の裾〜中腹の形）
  const quarter = pts[Math.round(topIdx / 2)]; // 左半分の中間点
  const ellipseYatX = H * (1 - Math.sqrt(Math.max(0, 1 - Math.pow((quarter.x - W / 2) / (W / 2), 2))));
  assert.ok(quarter.y > ellipseYatX + 0.3, `中間点が半楕円と差がない: ベル型 ${quarter.y} vs 半楕円 ${ellipseYatX}`);
  // 両端は袖幅いっぱいの位置にある（脇下の角）
  assert.ok(Math.abs(pts[0].x) < 1e-9 && Math.abs(pts[0].y - H) < 1e-9, "左脇下の角がずれている");
  assert.ok(Math.abs(pts[pts.length - 1].x - W) < 1e-9 && Math.abs(pts[pts.length - 1].y - H) < 1e-9, "右脇下の角がずれている");
});

test("袖山の高さ／幅は公開型紙の実例範囲（0.2〜0.4）に入る", () => {
  const r = computePattern(M);
  const ratio = r.sleeve.capHeight / r.Ws;
  assert.ok(ratio >= 0.2 && ratio <= 0.4, `比率 ${ratio} が範囲外（半円は0.5）`);
});

test("袖ぐりの弧長は深さ（直線距離）より長い（カーブしている）", () => {
  const r = computePattern(M);
  assert.ok(r.armhole.lenPerPiece > r.armhole.depth);
  assert.ok(Math.abs(polyLen(r.armhole.arcPoints) - r.armhole.lenPerPiece) < 1e-9);
});

// ---- PDFのスケール目安 ----
const pdf = require("../src/pdf.js");
const stubPiece = { name: "身頃", count: "×2枚" };

test("型紙ページ（タイル）には5cmチェックと10cm定規が入り、寸法が実寸どおり", () => {
  const svg = pdf.tileSvg(stubPiece, () => "<g/>", 0, 0, 19, 26.1, "身頃（×2枚）");
  // SVGの物理サイズ: 幅190mm、高さは型紙261mm＋スケール帯16mm＝277mm
  assert.ok(svg.includes('width="190.0mm"'), "幅190mm");
  assert.ok(svg.includes('height="277.0mm"'), "高さ277mm（A4印刷範囲に収まる）");
  // 5cmチェック四角（width=5cm）
  assert.ok(/<rect[^>]*width="5" height="0\.85"/.test(svg), "5cmチェック四角がある");
  // 10cm定規: 長さ10の線と11本の目盛り
  assert.ok(svg.includes(">10cm</text>"), "10cm定規のラベルがある");
});

test("狭いページでは定規は省略されるが5cmチェックは残る", () => {
  const svg = pdf.tileSvg(stubPiece, () => "<g/>", 0, 0, 12.5, 12, "袖（×2枚）");
  assert.ok(/<rect[^>]*width="5" height="0\.85"/.test(svg), "5cmチェックはある");
  assert.ok(!svg.includes(">10cm</text>"), "定規は省略");
  assert.ok(svg.includes('height="136.0mm"'), "高さ=型紙120mm＋帯16mm");
});

test("表紙にも5cmチェックがある", () => {
  const r = computePattern({ ...M, seamOn: true, seamAllowance: 0.7 });
  const svg = pdf.coverSvg(r);
  assert.ok(/<rect[^>]*width="5" height="1"/.test(svg), "表紙の5cmチェック");
});

test("袖ぐりはゆるやかなカーブ（くびれ過ぎない）", () => {
  const r = computePattern(M);
  // 凹みは腕回り（ゆとり後）の10%程度まで（以前の24%では身頃がくびれて袖が付かない）
  assert.ok(r.armhole.scoop <= r.Ae * 0.101, `凹み ${r.armhole.scoop} が深すぎる`);
  // 袖ぐり中央の高さでの身頃幅が、元の幅の85%以上残る
  assert.ok(r.Wb - 2 * r.armhole.scoop >= r.Wb * 0.85, "身頃がくびれ過ぎている");
  // それでも袖ぐり1周は袖幅以上あり、袖山と長さが一致する
  assert.ok(r.armhole.loopLen >= r.Ws, "袖ぐり1周が袖幅未満");
  assert.ok(r.lengths.capDiff < 0.01, "袖山と袖ぐり1周の長さが合っていない");
});

test("寸法入力は身体の上からの順（首回り→胴回り→腕回り→着丈→袖丈）", () => {
  const fs = require("fs");
  const html = fs.readFileSync(__dirname + "/../index.html", "utf8");
  const order = ["inNeck", "inChest", "inArm", "inLength", "inSleeve"].map((id) => html.indexOf(`id="${id}"`));
  assert.ok(order.every((i) => i >= 0), "入力欄が見つからない");
  assert.ok(order.every((v, i) => i === 0 || v > order[i - 1]), `入力順が身体の順になっていない: ${order}`);
});

test("基準サイズはユーザーのぬいの実寸（2026-12-08）で、長さが一致する", () => {
  const { DEFAULTS } = require("../src/pattern.js");
  assert.equal(DEFAULTS.chest, 28.5);
  assert.equal(DEFAULTS.length, 6);
  assert.equal(DEFAULTS.neck, 20);
  assert.equal(DEFAULTS.arm, 8);
  assert.equal(DEFAULTS.sleeveLength, 3);
  const r = computePattern({}); // 既定値=基準サイズ
  assert.ok(r.lengths.capDiff < 0.01, "袖山と袖ぐり1周の長さが合っていない");
  assert.ok(r.armhole.loopLen >= r.Ws, "袖ぐり1周が袖幅未満（腕が通らない）");
});
