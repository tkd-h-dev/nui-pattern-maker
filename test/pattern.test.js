"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { computePattern, polyLen, offsetPolygon, offsetPolygonVar } = require("../src/pattern.js");

const M = { chest: 32, length: 11, neck: 20, arm: 11, sleeveLength: 6, easePct: 10 };
const SIZES = [M,
  { chest: 24, length: 8, neck: 16, arm: 8, sleeveLength: 4.5, easePct: 10 },
  { chest: 44, length: 15, neck: 26, arm: 14, sleeveLength: 8.5, easePct: 5 },
  { chest: 28.5, length: 6, neck: 20, arm: 8, sleeveLength: 3, easePct: 10 }]; // 基準（ぬい実寸）

test("パーツ構成: 前身頃1枚＋後身頃（左右）＋袖", () => {
  const r = computePattern(M);
  assert.equal(r.pieces.filter((p) => p.id === "body").length, 1); // 前身頃
  assert.equal(r.pieces.filter((p) => p.id === "back").length, 2); // 後身頃 左右
  assert.equal(r.pieces.filter((p) => p.id === "sleeve").length, 1);
  assert.equal(r.pieces.length, 4);
});

test("後身頃は背中の真ん中で分かれ、マジックテープ用の重なり代がある", () => {
  const r = computePattern(M);
  const [bl, br] = r.pieces.filter((p) => p.id === "back");
  const cx = r.Wb / 2;
  const leftMaxX = Math.max(...bl.pts.map((p) => p.x));
  const rightMinX = Math.min(...br.pts.map((p) => p.x));
  // 各半分が中心を越えて伸び、重なる帯の幅 = velcroOverlap
  assert.ok(Math.abs(leftMaxX - (cx + r.velcro.each)) < 1e-9, `左の重なり代: ${leftMaxX}`);
  assert.ok(Math.abs(rightMinX - (cx - r.velcro.each)) < 1e-9, `右の重なり代: ${rightMinX}`);
  assert.ok(Math.abs((leftMaxX - rightMinX) - r.velcro.band) < 1e-9, "重なる帯の幅が合わない");
  assert.ok(r.velcro.band >= 1.2 && r.velcro.band <= 2.0, `帯の幅 ${r.velcro.band} がテープ用に不適`);
  // 左右は鏡像
  for (const p of bl.pts) {
    assert.ok(br.pts.some((q) => Math.abs(q.x - (r.Wb - p.x)) < 1e-9 && Math.abs(q.y - p.y) < 1e-9), `鏡像点がない: (${p.x}, ${p.y})`);
  }
  // 前身頃は分割されず幅いっぱい
  const front = r.pieces.find((p) => p.id === "body");
  assert.ok(Math.abs(Math.max(...front.pts.map((p) => p.x)) - r.Wb) < 1e-9);
});

test("袖はラグランの別パーツで出る", () => {
  const r = computePattern(M);
  const sleeve = r.pieces.find((p) => p.id === "sleeve");
  assert.ok(sleeve);
  assert.match(sleeve.name, /ラグラン/);
});

test("身頃に肩線・袖ぐりがない（首ぐりの端から脇へラグラン線が直行する）", () => {
  const r = computePattern(M);
  const body = r.pieces.find((p) => p.id === "body");
  const D = r.raglan.depth;
  // 肩の角（左上・右上の隅）が輪郭に存在しない
  assert.ok(!body.pts.some((p) => Math.abs(p.x) < 1e-9 && Math.abs(p.y) < 1e-9), "左肩の角がある");
  assert.ok(!body.pts.some((p) => Math.abs(p.x - r.Wb) < 1e-9 && Math.abs(p.y) < 1e-9), "右肩の角がある");
  // 脇の点（両側）が輪郭にある
  assert.ok(body.pts.some((p) => Math.abs(p.x - r.Wb) < 1e-9 && Math.abs(p.y - D) < 1e-9), "右脇の点がない");
  assert.ok(body.pts.some((p) => Math.abs(p.x) < 1e-9 && Math.abs(p.y - D) < 1e-9), "左脇の点がない");
  // ラグラン線の中点付近の点がある（首ぐりの端→脇を直線で結んでいる）
  const midX = (r.Wb / 2 + r.neckW / 2 + r.Wb) / 2;
  assert.ok(body.pts.some((p) => Math.abs(p.x - midX) < 0.6 && Math.abs(p.y - D / 2) < 0.6), "ラグラン線の中点がない");
});

test("ラグラン線の長さが身頃⇔袖で一致する（縫い合わせが合う）", () => {
  for (const size of SIZES) {
    const r = computePattern(size);
    assert.ok(r.lengths.raglanDiff < 0.01, `差が大きすぎる: ${r.lengths.raglanDiff}cm`);
    assert.ok(r.raglan.len > 0);
  }
});

test("衿ぐり1周（身頃の首ぐり弧×2＋袖の上辺×2）が首回り（ゆとり後）と一致する", () => {
  for (const size of SIZES) {
    const r = computePattern(size);
    assert.ok(r.lengths.neckDiff < 0.05, `差が大きすぎる: ${r.lengths.neckDiff}cm`);
    assert.ok(Math.abs(r.lengths.neckTotal - r.Ne) < 0.05);
  }
});

test("衿の両端が尖らない（首ぐりとラグラン線の角が鈍角）", () => {
  const r = computePattern(M);
  const front = r.pieces.find((p) => p.id === "body");
  const corner = { x: r.Wb / 2 + r.neckW / 2, y: 0 }; // 右の首ぐりの端
  const idx = front.pts.findIndex((p) => Math.abs(p.x - corner.x) < 1e-9 && Math.abs(p.y) < 1e-9);
  assert.ok(idx >= 0, "首ぐりの端の点が輪郭にない");
  const n = front.pts.length;
  const prev = front.pts[(idx - 1 + n) % n], next = front.pts[(idx + 1) % n];
  const v1 = { x: prev.x - corner.x, y: prev.y - corner.y };
  const v2 = { x: next.x - corner.x, y: next.y - corner.y };
  const cos = (v1.x * v2.x + v1.y * v2.y) / (Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y));
  const angle = Math.acos(Math.max(-1, Math.min(1, cos))) * 180 / Math.PI;
  assert.ok(angle > 75, `衿の端の角が ${angle.toFixed(0)}° で尖っている`);
});

test("裁ち切り線が尖らない（縫い代の角が突き出しすぎない）", () => {
  const r = computePattern(M);
  for (const p of r.pieces) {
    assert.equal(p.cutPts.length, p.pts.length);
    p.pts.forEach((pt, i) => {
      const d = Math.hypot(p.cutPts[i].x - pt.x, p.cutPts[i].y - pt.y);
      // 直角の角でも縫い代×√2≈1.41倍は出る。尖った角（旧・衿の端）では2倍を超えた
      assert.ok(d <= 0.7 * 1.6, `${p.name} の裁ち切り線が ${d.toFixed(2)}cm 突き出している`);
    });
  }
});

test("首ぐりの深さ調整が効き、衿ぐり1周の一致は保たれる", () => {
  const base = computePattern({});
  const deep = computePattern({ neckDepthAdj: 0.5 });
  const shallow = computePattern({ neckDepthAdj: -0.5 });
  assert.ok(deep.neckD > base.neckD + 0.2, `深さ調整+0.5: ${base.neckD} → ${deep.neckD}`);
  assert.ok(shallow.neckD < base.neckD - 0.2, `深さ調整-0.5: ${base.neckD} → ${shallow.neckD}`);
  assert.ok(deep.lengths.neckDiff < 0.05 && shallow.lengths.neckDiff < 0.05, "深さを変えても衿ぐり1周は首回りに合う");
});

test("衿ぐりの丸み調整で端の角の柔らかさが変わり、1周の一致は保たれる", () => {
  const cornerAngle = (r) => {
    const front = r.pieces.find((p) => p.id === "body");
    const corner = { x: r.Wb / 2 + r.neckW / 2, y: 0 };
    const idx = front.pts.findIndex((p) => Math.abs(p.x - corner.x) < 1e-9 && Math.abs(p.y) < 1e-9);
    const n = front.pts.length;
    const prev = front.pts[(idx - 1 + n) % n], next = front.pts[(idx + 1) % n];
    const v1 = { x: prev.x - corner.x, y: prev.y - corner.y };
    const v2 = { x: next.x - corner.x, y: next.y - corner.y };
    const cos = (v1.x * v2.x + v1.y * v2.y) / (Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y));
    return Math.acos(Math.max(-1, Math.min(1, cos))) * 180 / Math.PI;
  };
  const sharp = computePattern({ neckRoundness: 0.15 });
  const round = computePattern({ neckRoundness: 0.65 });
  assert.ok(cornerAngle(round) > cornerAngle(sharp) + 5, `丸み大で角が柔らかくなる: ${cornerAngle(sharp).toFixed(0)}° → ${cornerAngle(round).toFixed(0)}°`);
  assert.ok(sharp.lengths.neckDiff < 0.05 && round.lengths.neckDiff < 0.05, "丸みを変えても衿ぐり1周は合う");
});

test("衿ぐりの前・後ろを別々に調整でき、1周の一致とラグラン線は保たれる", () => {
  const base = computePattern({});
  assert.ok(Math.abs(base.neckDF - base.neckDB) < 1e-9, "初期状態では前後同じ深さ");
  const f = computePattern({ neckDepthAdjF: 0.8 }); // 前だけ深く
  assert.ok(f.neckDF > base.neckDF + 0.4, `前が深くなる: ${base.neckDF} → ${f.neckDF}`);
  assert.ok(f.neckDB < base.neckDB + 0.05, `後ろは深くならない: ${base.neckDB} → ${f.neckDB}`);
  assert.ok(f.lengths.neckDiff < 0.05, "衿ぐり1周は首回りに合う");
  assert.ok(f.lengths.raglanDiff < 0.01, "ラグラン線の一致は変わらない（幅は前後共通）");
  const b = computePattern({ neckDepthAdjB: -0.6 }); // 後ろだけ浅く
  assert.ok(b.neckDB < base.neckDB - 0.3, `後ろが浅くなる: ${base.neckDB} → ${b.neckDB}`);
  assert.ok(b.lengths.neckDiff < 0.05);
  // 前身頃と後身頃で首ぐり線の最下点が実際に違う
  const frontNeck = f.pieces.find((p) => p.id === "body").seams.find((s) => s.type === "neck");
  const backNeck = f.pieces.find((p) => p.id === "back").seams.find((s) => s.type === "neck");
  assert.ok(Math.abs(Math.max(...frontNeck.pts.map((p) => p.y)) - f.neckDF) < 0.05, "前の首ぐり線の深さ");
  assert.ok(Math.abs(Math.max(...backNeck.pts.map((p) => p.y)) - f.neckDB) < 0.05, "後ろの首ぐり線の深さ");
});

test("首ぐりが開きすぎない（幅・深さの上限）", () => {
  const r = computePattern({}); // 基準サイズ
  assert.ok(r.neckW <= r.Wb * 0.58, `首ぐり幅 ${r.neckW} が身頃幅 ${r.Wb} に対して広すぎる`); // ベジェ版は半楕円版より約0.25cm広い
  assert.ok(r.neckD <= r.neckW * 0.21, `首ぐり深さ ${r.neckD} が深すぎる`);
});

test("袖は左右対称（反転せず同じ向きで2枚使える）", () => {
  const r = computePattern(M);
  const sleeve = r.pieces.find((p) => p.id === "sleeve");
  for (const p of sleeve.pts) {
    assert.ok(
      sleeve.pts.some((q) => Math.abs(q.x - (r.Ws - p.x)) < 1e-9 && Math.abs(q.y - p.y) < 1e-9),
      `対称点がない: (${p.x}, ${p.y})`
    );
  }
});

test("袖口を腕が通る（袖口幅 ≧ 腕の実寸）", () => {
  for (const size of SIZES) {
    const r = computePattern(size);
    assert.ok(r.sleeve.cuffWidth >= size.arm - 1e-9, `袖口 ${r.sleeve.cuffWidth} < 腕 ${size.arm}`);
  }
});

test("基準サイズでは脇線が確保できる（セットイン版の0.7cmから改善）", () => {
  const r = computePattern({}); // 既定値=基準サイズ
  assert.ok(r.lengths.side >= 1.5, `脇線 ${r.lengths.side}cm が短すぎる`);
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
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const seg = (a, b, c, d) => {
    const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
    const straddle = (u, v) => (u > 1e-9 && v < -1e-9) || (u < -1e-9 && v > 1e-9);
    return straddle(d1, d2) && straddle(d3, d4); // 共線（同一直線上の隣接辺）は交差に数えない
  };
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (Math.abs(i - j) <= 1 || (i === 0 && j === n - 1)) continue;
      assert.ok(!seg(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n]), `辺 ${i} と ${j} が交差`);
    }
  }
  // 首ぐりの最下点（中心・深さ neckD）が輪郭に含まれる
  const centerPt = pts.reduce((a, b) => (Math.abs(b.x - r.Wb / 2) < Math.abs(a.x - r.Wb / 2) ? b : a));
  assert.ok(Math.abs(centerPt.y - r.neckD) < 0.05, `首ぐり最下点 y=${centerPt.y} != ${r.neckD}`);
});

test("袖の輪郭が自己交差しない", () => {
  const r = computePattern(M);
  const pts = r.pieces.find((p) => p.id === "sleeve").pts;
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const seg = (a, b, c, d) => {
    const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
    const straddle = (u, v) => (u > 1e-9 && v < -1e-9) || (u < -1e-9 && v > 1e-9);
    return straddle(d1, d2) && straddle(d3, d4); // 共線（同一直線上の隣接辺）は交差に数えない
  };
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (Math.abs(i - j) <= 1 || (i === 0 && j === n - 1)) continue;
      assert.ok(!seg(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n]), `辺 ${i} と ${j} が交差`);
    }
  }
});

// ---- PDFのスケール目安 ----
const pdf = require("../src/pdf.js");
const stubPiece = { name: "身頃", count: "×2枚" };

test("型紙ページ（タイル）には5cmチェックと10cm定規が入り、寸法が実寸どおり", () => {
  const svg = pdf.tileSvg(stubPiece, () => "<g/>", 0, 0, 19, 24.9, "身頃（×2枚）");
  // SVGの物理サイズ: 幅190mm、高さは見出し帯12mm＋型紙249mm＋スケール帯16mm＝277mm
  assert.ok(svg.includes('width="190.0mm"'), "幅190mm");
  assert.ok(svg.includes('height="277.0mm"'), "高さ277mm（A4印刷範囲に収まる）");
  // 見出しは型紙エリアの外（上部の帯）にある: ラベルの y がタイル上端 (vy=0) より上
  assert.ok(svg.includes('y="-0.38"'), "見出しがヘッダー帯（型紙の外）にある");
  // 5cmチェック四角（width=5cm）
  assert.ok(/<rect[^>]*width="5" height="0\.85"/.test(svg), "5cmチェック四角がある");
  // 10cm定規: 長さ10の線と11本の目盛り
  assert.ok(svg.includes(">10cm</text>"), "10cm定規のラベルがある");
});

test("狭いページでは定規は省略されるが5cmチェックは残る", () => {
  const svg = pdf.tileSvg(stubPiece, () => "<g/>", 0, 0, 12.5, 12, "袖（×2枚）");
  assert.ok(/<rect[^>]*width="5" height="0\.85"/.test(svg), "5cmチェックはある");
  assert.ok(!svg.includes(">10cm</text>"), "定規は省略");
  assert.ok(svg.includes('height="148.0mm"'), "高さ=見出し帯12mm＋型紙120mm＋スケール帯16mm");
});

test("基準サイズではパーツが2ページに詰まる（パーツごとに1ページにしない）", () => {
  const r = computePattern({}); // 基準サイズ
  const { pages, big } = pdf.packPieces(r.pieces);
  assert.equal(big.length, 0, "タイル分割行きのパーツがない");
  assert.equal(pages.length, 2, `型紙は2ページに収まる（実際: ${pages.length}）`);
  const placed = pages.flat();
  assert.equal(placed.length, r.pieces.length, "全パーツが配置される");
  for (const page of pages) {
    for (const a of page) {
      assert.ok(a.x + a.p.bb.w <= pdf.PAGE_W_CM + 1e-9 && a.y + a.p.bb.h <= pdf.AREA_H_CM + 1e-9, "ページ内に収まる");
      for (const b of page) {
        if (a === b) continue;
        const overlap = a.x < b.x + b.p.bb.w && b.x < a.x + a.p.bb.w && a.y < b.y + b.p.bb.h && b.y < a.y + a.p.bb.h;
        assert.ok(!overlap, `${a.p.name} と ${b.p.name} が重なっている`);
      }
    }
  }
  const svg = pdf.pageSvg(pages[0], () => "<g/>", "型紙 1ページ目");
  assert.ok(svg.includes('height="277.0mm"'), "詰めたページもA4印刷範囲いっぱい");
  assert.ok(/<rect[^>]*width="5" height="0\.85"/.test(svg), "詰めたページにも5cmチェック");
});

test("細長いパーツ（着物の衿）は印刷で90°回転してA4の縦に平行に置かれる", () => {
  const r = computePattern({ garment: "kimono", kimonoCollarWidth: 0.5, kimonoSleeveLength: 4.2, sleeveDrop: 5, kimonoHemAllowance: 1.5 });
  const { pages, big } = pdf.packPieces(r.pieces);
  const placed = pages.flat();
  const collar = placed.find((pl) => pl.p.id === "kcollar");
  assert.ok(collar, "衿が詰め込みページに入る（タイル分割にならない）");
  assert.equal(collar.rot, true, "衿は90°回転して置かれる");
  assert.ok(!big.some((p) => p.id === "kcollar"), "衿はタイル分割行きにならない");
  assert.ok(collar.x + collar.p.bb.h <= pdf.PAGE_W_CM + 1e-9 && collar.y + collar.p.bb.w <= pdf.AREA_H_CM + 1e-9, "回転後の寸法でページ内に収まる");
  const page = pages.find((pg) => pg.includes(collar));
  const svg = pdf.pageSvg(page, () => "<g/>", "型紙");
  assert.ok(svg.includes("rotate(-90)"), "ページSVGに回転が入る");
});

test("大きすぎるパーツは詰め込みから外れてタイル分割行きになる", () => {
  const r = computePattern({ chest: 120, length: 40, neck: 60, arm: 30, sleeveLength: 20, easePct: 10 });
  const { big } = pdf.packPieces(r.pieces);
  assert.ok(big.length >= 1, "大きいパーツが big に分けられる");
});

test("パーツは白地で、縫い合わせる線同士が同じ色で示される", () => {
  const r = computePattern(M);
  for (const p of r.pieces) assert.equal(p.fill, "#ffffff", `${p.name} が白地`);
  const colorsOf = (piece, type) => piece.seams.filter((s) => s.type === type).map((s) => s.color);
  const front = r.pieces.find((p) => p.id === "body");
  const backs = r.pieces.filter((p) => p.id === "back");
  const sleeve = r.pieces.find((p) => p.id === "sleeve");
  // ラグラン線: 身頃（前・後）と袖で同じ色
  assert.ok(colorsOf(front, "raglan").length >= 2 && colorsOf(sleeve, "raglan").length >= 2);
  assert.equal(colorsOf(front, "raglan")[0], colorsOf(sleeve, "raglan")[0]);
  assert.equal(colorsOf(backs[0], "raglan")[0], colorsOf(sleeve, "raglan")[0]);
  // 脇線: 前と後で同じ色
  assert.equal(colorsOf(front, "side")[0], colorsOf(backs[0], "side")[0]);
  // 袖下線は袖に2本（袖どうしを縫う）
  assert.equal(colorsOf(sleeve, "under").length, 2);
  assert.equal(colorsOf(sleeve, "under")[0], colorsOf(sleeve, "under")[1]);
  // 背中の合わせ: 左右で同じ色
  assert.equal(colorsOf(backs[0], "back")[0], colorsOf(backs[1], "back")[0]);
  // 色つき線はすべて輪郭の点の上にある（浮いた線がない）
  for (const p of r.pieces) for (const s of p.seams) for (const pt of s.pts) {
    assert.ok(p.pts.some((q) => Math.abs(q.x - pt.x) < 1e-9 && Math.abs(q.y - pt.y) < 1e-9), `${p.name} の ${s.type} 線が輪郭から浮いている`);
  }
});

test("Tシャツ（初期状態）ではスカートは付かない", () => {
  const r = computePattern({});
  assert.equal(r.garment, "tshirt");
  assert.equal(r.skirt, null);
  assert.ok(!r.pieces.some((p) => p.id === "skirt"));
  const front = r.pieces.find((p) => p.id === "body");
  assert.ok(!front.seams.some((s) => s.type === "waist"), "身頃の裾にウエスト線は付かない");
});

test("ギャザースカート: 上辺の長さが（ウエスト＋重なり代）×倍率で、身頃の裾と色が対応する", () => {
  const r = computePattern({ garment: "gather" });
  const sk = r.pieces.find((p) => p.id === "skirt");
  assert.ok(sk, "スカートパーツがある");
  const top = sk.seams.find((s) => s.type === "waist");
  assert.ok(Math.abs(polyLen(top.pts) - (r.Be + 1.5) * r.skirt.ratio) < 0.05, "上辺の長さ");
  assert.ok(Math.abs(sk.bbF.h - r.skirt.len) < 1e-9, "スカート丈");
  // 身頃の裾にも同じ色のウエスト線が付く
  const front = r.pieces.find((p) => p.id === "body");
  const hem = front.seams.find((s) => s.type === "waist");
  assert.ok(hem && hem.color === top.color, "身頃の裾 ⇔ スカート上辺の色対応");
  assert.ok(Math.abs(polyLen(hem.pts) - r.Wb) < 1e-9, "前身頃の裾の長さ");
  // 背中の開き（両端）がピンクで対応
  assert.equal(sk.seams.filter((s) => s.type === "back").length, 2);
});

test("サーキュラースカート: 半分・輪の1枚で、内円の弧長×2がウエスト＋重なり代", () => {
  const r = computePattern({ garment: "circle" });
  const sks = r.pieces.filter((p) => p.id === "skirt");
  assert.equal(sks.length, 1, "スカートは1枚（半分）");
  const sk = sks[0];
  const inner = sk.seams.find((s) => s.type === "waist");
  assert.ok(Math.abs(polyLen(inner.pts) * 2 - (r.Be + 1.5)) < 0.1, `内円の弧長×2 ${polyLen(inner.pts) * 2}`);
  assert.ok(Math.abs((r.skirt.R - r.skirt.rIn) - r.skirt.len) < 1e-9, "スカート丈ぶんの幅（外径−内径）");
  assert.equal(sk.seams.filter((s) => s.type === "back").length, 1, "背中の開き（スリット）は片端だけ");
  // 輪（折り線）があり、折り線上の裁ち切り点は折り線からはみ出さない
  assert.ok(sk.fold, "輪の折り線がある");
  for (const f of sk.foldFix) {
    assert.ok(Math.abs(sk.cutPts[f.i].x - sk.pts[f.i].x) < 1e-9, "折り線上の裁ち切り点は折り線の上にある");
  }
  // 輪郭が自己交差しない（全円のスリットで端点が一致する箇所は除く）
  const pts = sk.pts;
  const seg = (a, b, c, d) => {
    const cr = (o, p, q) => (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x);
    const d1 = cr(c, d, a), d2 = cr(c, d, b), d3 = cr(a, b, c), d4 = cr(a, b, d);
    return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
  };
  let cross = false;
  for (let i = 0; i < pts.length && !cross; i++) for (let j = i + 2; j < pts.length; j++) {
    if (i === 0 && j === pts.length - 1) continue;
    if (seg(pts[i], pts[(i + 1) % pts.length], pts[j], pts[(j + 1) % pts.length])) { cross = true; break; }
  }
  assert.ok(!cross, "サーキュラースカートの輪郭が交差している");
});

test("サーキュラーの広がりを選べる: 角度を狭めると内半径が大きくなり、内円の合計は変わらない", () => {
  const full = computePattern({ garment: "circle", circleAngle: 360 });
  const half = computePattern({ garment: "circle", circleAngle: 180 });
  const quarter = computePattern({ garment: "circle", circleAngle: 90 });
  assert.ok(Math.abs(full.skirt.rIn - (full.Be + 1.5) / (2 * Math.PI)) < 0.01, "全円の内半径");
  assert.ok(Math.abs(half.skirt.rIn - (half.Be + 1.5) / Math.PI) < 0.01, "半円では内半径が約2倍");
  assert.ok(Math.abs(quarter.skirt.rIn - (quarter.Be + 1.5) / (Math.PI / 2)) < 0.01, "1/4円では内半径が約4倍");
  for (const r of [full, half, quarter]) {
    const sk = r.pieces.find((p) => p.id === "skirt");
    const total = polyLen(sk.seams.find((s) => s.type === "waist").pts) * 2; // 半分・輪なので2倍
    assert.ok(Math.abs(total - (r.Be + 1.5)) < 0.15, `${r.skirt.angleDeg}°でも内円がウエスト＋重なり代に合う: ${total}`);
  }
  // 半円のスカートは全円より平たくなる（裾の広がりが控えめ）
  const skFull = full.pieces.find((p) => p.id === "skirt");
  const skHalf = half.pieces.find((p) => p.id === "skirt");
  assert.ok(skHalf.bbF.h < skFull.bbF.h, `半円は全円より平たい: ${skHalf.bbF.h} < ${skFull.bbF.h}`);
});

test("ゆとりは身幅と袖（腕回り）で別々に効く", () => {
  const base = computePattern({});
  const armOnly = computePattern({ armEasePct: 30 }); // 袖だけゆとりを増やす
  assert.ok(Math.abs(armOnly.Ae - 8 * 1.3) < 1e-9, `出来上がり腕回り: ${armOnly.Ae}`);
  assert.ok(Math.abs(armOnly.Ws - armOnly.Ae) < 1e-9, "袖の付け根幅は出来上がり腕回り");
  assert.ok(Math.abs(armOnly.Be - base.Be) < 1e-9, "胴回りは変わらない");
  assert.ok(Math.abs(armOnly.Ne - base.Ne) < 1e-9, "首回りは変わらない");
  assert.ok(Math.abs(armOnly.neckW - base.neckW) < 1e-9, "首ぐり幅も変わらない");
  const bodyOnly = computePattern({ easePct: 3 }); // 身幅だけ変える
  assert.ok(Math.abs(bodyOnly.Be - 28.5 * 1.03) < 1e-9, "胴回りは3%で効く");
  assert.ok(Math.abs(bodyOnly.Ae - base.Ae) < 1e-9, "腕回りは変わらない");
});

test("画面の保存機能と広がり選択の配線がある", () => {
  const fs = require("node:fs"), path = require("node:path");
  const app = fs.readFileSync(path.join(__dirname, "..", "src", "app.js"), "utf8");
  assert.ok(/let circleAngle/.test(app), "circleAngle が宣言されている（未宣言だと画面が止まる）");
  assert.ok(app.includes("nuiPatternPresets.v1"), "寸法保存の保存先がある");
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  for (const id of ["presetName", "presetList", "btnSavePreset", "btnLoadPreset", "btnDelPreset"]) {
    assert.ok(html.includes(`id="${id}"`), `index.html に ${id} がある`);
  }
  for (const a of ["360", "270", "180", "90"]) assert.ok(html.includes(`data-angle="${a}"`), `広がり ${a}° のボタンがある`);
});

test("serve.js の /api/presets でファイルに保存して読み戻せる", async () => {
  const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
  const { spawn } = require("node:child_process");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nui-presets-"));
  const file = path.join(tmp, "presets.json");
  const port = 18977;
  const child = spawn(process.execPath, [path.join(__dirname, "..", "scripts", "serve.js")],
    { env: { ...process.env, PORT: String(port), NUI_PRESETS_FILE: file }, stdio: "ignore" });
  try {
    let up = false;
    for (let i = 0; i < 50 && !up; i++) {
      try { const r = await fetch(`http://localhost:${port}/api/presets`); up = r.ok; }
      catch (e) { await new Promise((r) => setTimeout(r, 100)); }
    }
    assert.ok(up, "サーバーが起動する");
    const empty = await (await fetch(`http://localhost:${port}/api/presets`)).json();
    assert.deepEqual(empty, {}, "ファイルがなければ空");
    const post = await fetch(`http://localhost:${port}/api/presets`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ "テストぬい": { chest: "28.5" } }),
    });
    assert.ok(post.ok, "保存できる");
    const got = await (await fetch(`http://localhost:${port}/api/presets`)).json();
    assert.equal(got["テストぬい"].chest, "28.5", "読み戻せる");
    assert.ok(fs.existsSync(file), "指定したファイルに書かれている");
  } finally {
    child.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("表紙ページはなく、型紙ページに5cmチェックがある", () => {
  assert.equal(pdf.coverSvg, undefined, "表紙（説明ページ）は廃止");
  const r = computePattern({});
  const { pages } = pdf.packPieces(r.pieces);
  const svg = pdf.pageSvg(pages[0], () => "<g/>", "型紙 1ページ目");
  assert.ok(/<rect[^>]*width="5" height="1"/.test(svg) || svg.includes('width="5"'), "型紙ページのスケール帯に5cmチェック");
});

test("衿オプション: 丸衿とレギュラーカラー（付け線が衿ぐり半周と一致）", () => {
  assert.equal(computePattern({}).pieces.filter((p) => p.id === "collar").length, 0, "既定は衿なし");
  for (const type of ["round", "regular"]) {
    const r = computePattern({ collar: type, collarWidth: type === "round" ? 1.8 : 2.4 });
    const cs = r.pieces.filter((p) => p.id === "collar");
    assert.equal(cs.length, 2, `${type} は左右2枚`);
    for (const c of cs) {
      const innerLen = polyLen(c.seams.find((s) => s.type === "neck").pts);
      assert.ok(Math.abs(innerLen - r.Ne / 2) < 0.15, `${type} の付け線 ${innerLen} が衿ぐり半周 ${r.Ne / 2} と合う`);
      assert.equal(c.seams.filter((s) => s.type === "back").length, 1, "背中心の端が1つ");
    }
    if (type === "regular") {
      assert.ok(cs[0].guides && cs[0].guides.length > 10, "レギュラーには折り線ガイドがある");
      // 前端は斜めに切って襟先を作る: 開き約80°（標準75〜90°）、襟先は上衿の幅より長い
      assert.ok(r.collar.opening > 75 && r.collar.opening < 90, `開き ${r.collar.opening}° が標準の範囲`);
      assert.ok(r.collar.pointLen > r.collar.width - r.collar.stand, `襟先 ${r.collar.pointLen}cm が上衿幅より長い`);
    }
    if (type === "round") {
      assert.ok(!cs[0].guides, "丸衿に折り線はない");
      assert.equal(r.collar.taper, 2.2, "丸衿のカーブの既定は2.2cm");
    }
    assert.ok(Math.abs(r.collar.innerLen - r.Ne / 2) < 0.15, "衿情報の付け線長も一致");
  }
  const fs = require("fs");
  const html = fs.readFileSync(__dirname + "/../index.html", "utf8");
  assert.ok(html.includes('data-collar="round"') && html.includes('data-collar="regular"') && html.includes('id="inCollarW"'), "画面に衿ボタンと衿幅入力がある");
  assert.ok(html.includes('id="inRoundTaper"'), "画面に丸衿のカーブ入力がある");
  // 丸衿のカーブ: 大きいほど前端から遠い位置でも細くなっている（外側の線の面積が小さい）
  const area = (pts) => Math.abs(pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p.x * q.y - q.x * p.y; }, 0)) / 2;
  const gentle = computePattern({ collar: "round", collarWidth: 1.8, roundTaper: 3 });
  const sharp = computePattern({ collar: "round", collarWidth: 1.8, roundTaper: 0.5 });
  const aG = area(gentle.pieces.find((p) => p.name === "衿（右）").pts);
  const aS = area(sharp.pieces.find((p) => p.name === "衿（右）").pts);
  assert.ok(aG < aS - 0.5, `カーブが長いほど衿の面積が小さい (${aG} < ${aS})`);
  assert.equal(gentle.collar.taper, 3);
  assert.equal(computePattern({ collar: "round", roundTaper: 99 }).collar.taper, 4, "カーブは4cmで頭打ち");
  // 先端でも縫い代が切れていない（裁ち切り線が先端から縫い代ぶん離れている）
  const distToPoly = (p, poly) => {
    let m = Infinity;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const vx = b.x - a.x, vy = b.y - a.y;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / (vx * vx + vy * vy || 1)));
      m = Math.min(m, Math.hypot(p.x - (a.x + vx * t), p.y - (a.y + vy * t)));
    }
    return m;
  };
  for (const taper of [0.3, 2.2, 4]) {
    const rr = computePattern({ collar: "round", collarWidth: 1.8, roundTaper: taper });
    for (const c of rr.pieces.filter((p) => p.id === "collar")) {
      const neck = c.seams.find((s) => s.type === "neck").pts;
      const tip = neck[neck.length - 1];
      assert.ok(distToPoly(tip, c.cutPts) >= 0.7 * 0.9, `カーブ${taper}cm: 先端の縫い代が切れている`);
    }
  }
});

test("着物: 肩で折る一体型で、後ろ首ぐりが首回りの半分に沿い、衿と袖付けの長さが合う", () => {
  const r = computePattern({ garment: "kimono", length: 10 });
  assert.equal(r.pieces.length, 4, "身頃（右・左）・袖・衿（袖は1型紙で2枚）");
  const body = r.pieces.find((p) => p.name.includes("身頃（右"));
  const bodyL = r.pieces.find((p) => p.name.includes("身頃（左"));
  const sleeve = r.pieces.find((p) => p.id === "ksleeve");
  const kc = r.pieces.find((p) => p.id === "kcollar");
  // 後ろ首ぐりの弧は首回り（ゆとり後）の半分にぴったり沿う（肩で折るので位置の制約がない）
  assert.ok(Math.abs(r.kimono.neckArc - r.Ne / 2) < 0.05, `後ろ首ぐり ${r.kimono.neckArc} ≒ 首回りの半分 ${r.Ne / 2}`);
  const neck = body.seams.find((s) => s.type === "neck");
  let iNP0 = 0;
  neck.pts.forEach((p, i) => { if (p.x > neck.pts[iNP0].x) iNP0 = i; });
  assert.ok(Math.abs(polyLen(neck.pts.slice(0, iNP0 + 1)) - r.kimono.neckArc / 2) < 0.2, "身頃の首ぐり線のうち後ろ弧の部分が、肩点の丸み分を除いて後ろ弧の半分と一致");
  // 衿は「つまんだ後」の長さで作る: 仕上がりの斜め×2＋後ろ弧＋端の余裕2cm
  // （肩点の丸みで付け線が片側約0.5cmずつ短くなる分は誤差として見る）
  const colEdge = polyLen(kc.seams.find((s) => s.type === "neck").pts);
  assert.ok(Math.abs(colEdge * 2 - (2 * r.kimono.diagLen + r.kimono.neckArc + 2)) < 1.1, `衿は半分・輪の型紙で、付け線×2 ${colEdge * 2} ≒ 斜め×2＋後ろ弧＋端の余裕2cm`);
  assert.ok(kc.fold, "衿に輪（折り）のマークがある");
  assert.ok(Math.abs(Math.min(...kc.cutPts.map((p) => p.x))) < 1e-6, "輪の辺に縫い代は付かない（裁ち切り線が輪の上に乗る）");
  // 肩線はない（肩で折る）。折り線のガイドが首元のはし〜脇の角にある
  assert.ok(r.pieces.every((p) => !p.seams.some((s) => s.type === "shoulder")), "肩線はない");
  assert.ok(body.guides.some((g) => g.y1 === 0 && g.y2 === 0 && g.x2 > g.x1), "肩の折り線のガイドがある");
  // 肩点で衿の付け線が鋭角に折り返さない（方向変化が鈍角側に収まる）
  let iNP = 0;
  neck.pts.forEach((p, i) => { if (p.x > neck.pts[iNP].x) iNP = i; });
  const pv = neck.pts[iNP - 1], np = neck.pts[iNP], nv = neck.pts[iNP + 1];
  const v1 = { x: np.x - pv.x, y: np.y - pv.y }, v2 = { x: nv.x - np.x, y: nv.y - np.y };
  const turn = Math.acos(Math.min(1, Math.max(-1, (v1.x * v2.x + v1.y * v2.y) / (Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y))))) * 180 / Math.PI;
  assert.ok(turn < 95, `肩点での付け線の方向変化 ${turn}° が95°未満（旧分離型は約149°）`);
  // 身頃は前後一体: 高さ＝着丈×2、幅＝前身頃幅＋つまみ分＋末広がり
  const Wf = r.Wb * 0.80;
  const bXs = body.pts.map((p) => p.x), bYs = body.pts.map((p) => p.y);
  assert.ok(Math.abs(Math.max(...bYs) - Math.min(...bYs) - 20) < 1e-9, "身頃の高さは着丈×2（前後一体）");
  assert.ok(Math.abs(Math.max(...bXs) - Math.min(...bXs) - (Wf + 1 + r.kimono.flare + r.kimono.inset / 2)) < 1e-9, "身頃の幅は前身頃幅＋おくみのつまみ分＋末広がり＋脇の内寄せの半分（裾の全幅は内寄せ前と同じ）");
  // 肩の折りは目安（着丈×0.13、0.5〜1.2cm）まで短くする。首ぐりの弧は目標どおりのまま
  assert.ok(r.kimono.shoulder <= 1.2 + 1e-9 && r.kimono.shoulder > 0, `肩の折り ${r.kimono.shoulder} は目安以内`);
  // 打ち合わせの線が前あきに届く高さは着丈の半分
  const neckEnd = body.seams.find((s) => s.type === "neck").pts.at(-1);
  assert.ok(Math.abs(-neckEnd.y - 10 * 0.5) < 1e-9, "斜め線の終わりは着丈の半分の高さ");
  assert.ok(r.kimono.flare > 0, "末広がりの広がり量がある");
  // おくみのガイド3本は縦で、上端がそろう（折り線1本と合わせて4本。肩ダーツは2026-12-16に廃止）
  assert.equal((body.guides || []).length, 4, "肩の折り線1本＋おくみのガイド3本");
  const okumiGuides = body.guides.slice(-3); // おくみのガイドは最後の3本
  assert.ok(okumiGuides.every((g) => Math.abs(g.x1 - g.x2) < 1e-9), "おくみ線は裾に対して垂直（縦の線）");
  assert.ok(okumiGuides.every((g) => Math.abs(g.y1 - okumiGuides[0].y1) < 1e-9), "おくみガイド3本の上端は段の高さでそろう");
  // 斜め線のおくみの帯には幅1cmの水平な段がある（つまむと消えて設計どおりの曲線になる）
  const shelf = neck.pts.findIndex((p, i) => i > 0 && Math.abs(p.y - neck.pts[i - 1].y) < 1e-9 && Math.abs(Math.abs(p.x - neck.pts[i - 1].x) - 1) < 1e-9);
  assert.ok(shelf > 0, "斜め線に幅1cmの水平な段がある");
  // 袖付けは身頃（前後をまたぐ1本）と袖で一致
  const sA = polyLen(sleeve.seams.find((s) => s.type === "attach").pts);
  const bA = polyLen(body.seams.find((s) => s.type === "attach").pts);
  assert.ok(Math.abs(sA - bA) < 0.05, `袖付け: 袖側 ${sA} = 身頃側 ${bA}`);
  // 袖付けの線はわずかに斜め（肩の折り側が内側、端が外側の浅いV字）で、
  // 袖の付け線も同じ形に裁断するので、付けた袖は傾かない
  const attachPts = body.seams.find((s) => s.type === "attach").pts;
  assert.ok(r.kimono.bow > 0, "袖付けの斜め（bow）が付いている");
  assert.ok(Math.abs(attachPts[1].x - (attachPts[0].x - r.kimono.bow)) < 1e-9, "袖付けの真ん中（肩の折り側）が端より内側");
  assert.ok(Math.abs(attachPts[2].x - attachPts[0].x) < 1e-9, "袖付けの両端は同じ位置（前後対称）");
  const sPts = sleeve.seams.find((s) => s.type === "attach").pts;
  assert.ok(Math.abs(sPts[0].x - r.kimono.bow) < 1e-9 && Math.abs(sPts[1].x) < 1e-9 && Math.abs(sPts[2].x - r.kimono.bow) < 1e-9, "袖の付け線も同じ浅いV字");
  const sideF = body.seams.filter((s) => s.type === "side")[0];
  assert.ok(Math.abs(Math.max(...sideF.pts.map((p) => p.x)) - (r.Wb + r.kimono.flare - r.kimono.inset / 2)) < 1e-9, "裾の角は末広がりから内寄せの半分を引いた位置");
  // 脇線は前後で一致（同じ身頃の上下）
  const sides = body.seams.filter((s) => s.type === "side");
  assert.ok(Math.abs(polyLen(sides[0].pts) - polyLen(sides[1].pts)) < 1e-9, "脇線が前後で一致");
  // 背中心は左右の縫い合わせで、長さが左右で一致
  const cR = polyLen(body.seams.find((s) => s.type === "back").pts);
  const cL = polyLen(bodyL.seams.find((s) => s.type === "back").pts);
  assert.ok(Math.abs(cR - cL) < 1e-9, "背中心の縫い目が左右で一致");
  // 首回りが大きいぬいでも後ろ弧は目標どおり
  const bigNeck = computePattern({ garment: "kimono", length: 10, neck: 26 });
  assert.ok(Math.abs(bigNeck.kimono.neckArc - bigNeck.Ne / 2) < 0.05, `首回りが大きくても後ろ弧 ${bigNeck.kimono.neckArc} ≒ 目標 ${bigNeck.Ne / 2}`);
  assert.ok(sleeve.fold, "袖に輪（折り）がある");
  assert.ok(r.pieces.every((p) => !p.seams.some((s) => s.type === "raglan")), "ラグラン線はない");
  const direct = computePattern({ garment: "kimono", length: 10, kimonoSleeveLength: 6 });
  const directSleeve = direct.pieces.find((p) => p.id === "ksleeve");
  const directXs = directSleeve.pts.map((p) => p.x);
  assert.ok(Math.abs(Math.max(...directXs) - Math.min(...directXs) - 6) < 1e-9, "袖の長さを変えると袖の横幅がその長さになる");
  assert.ok(Math.abs(direct.kimono.yuki - (direct.Wb / 2 + 6)) < 1e-9, "裄丈は身頃の半幅＋袖の長さで表示する");
  const fs = require("fs");
  const html = fs.readFileSync(__dirname + "/../index.html", "utf8");
  assert.ok(html.includes('data-garment="kimono"') && html.includes('id="inKimonoSleeve"') && html.includes('id="inSleeveDrop"'), "画面に着物ボタンと着物用寸法がある");
});

test("着物: ぬいの形（座りは末広がり、立ちは筒型）で脇線が変わる", () => {
  const base = { garment: "kimono", kimonoCollarWidth: 0.5, kimonoSleeveLength: 4.2, sleeveDrop: 5, kimonoHemAllowance: 1.5 };
  const sit = computePattern(base); // 既定は座り
  assert.equal(sit.kimono.shape, "sitting");
  assert.ok(sit.kimono.flare > 0, "座りは末広がり（裾が広がる）");
  const stand = computePattern({ ...base, kimonoShape: "standing" });
  assert.equal(stand.kimono.shape, "standing");
  assert.equal(stand.kimono.flare, 0, "立ちは筒型（裾の広がりなし）");
  const body = stand.pieces.find((p) => p.name.includes("右"));
  const sides = body.seams.filter((s) => s.type === "side");
  assert.ok(Math.abs(polyLen(sides[0].pts) - polyLen(sides[1].pts)) < 1e-9, "立ちでも脇線が前後で一致");
  const cornerX = Math.max(...sides[0].pts.map((p) => p.x));
  assert.ok(Math.abs(cornerX - (stand.Wb - stand.kimono.inset / 2)) < 1e-9, "立ちの裾の角は広がりなしの位置（裾の全幅は胴回りどおり）");
  assert.equal(stand.warnings.length, 0, "立ちでも警告なし");
  // 脇の内寄せが小さい体型（首回りが大きい）でも脇線はすぼまらない
  const bigNeck = computePattern({ garment: "kimono", kimonoShape: "standing", neck: 30, chest: 28.5, length: 6 });
  const bnBody = bigNeck.pieces.find((p) => p.name.includes("右"));
  const bnSide = bnBody.seams.filter((s) => s.type === "side")[1]; // 後ろ側
  assert.ok(bnSide.pts[bnSide.pts.length - 1].x >= bnSide.pts[0].x - 1e-9, "立ちでも脇線が裾に向けてすぼまらない");
  const html = require("node:fs").readFileSync(__dirname + "/../index.html", "utf8");
  assert.ok(html.includes('data-kshape="sitting"') && html.includes('data-kshape="standing"'), "画面にぬいの形の選択がある");
  const app = require("node:fs").readFileSync(__dirname + "/../src/app.js", "utf8");
  assert.ok(/let kimonoShape/.test(app), "kimonoShape が宣言されている（未宣言だと画面が止まる）");
});

test("着物の衿の太さは専用入力で調整できる", () => {
  const thin = computePattern({ garment: "kimono", kimonoCollarWidth: 0.5 });
  assert.equal(thin.kimono.collarWidth, 0.5, "衿の太さは5mmまで細くできる");
  const r = computePattern({ garment: "kimono", kimonoCollarWidth: 3 });
  const kc = r.pieces.find((p) => p.id === "kcollar");
  const ys = kc.pts.map((p) => p.y);
  assert.ok(Math.abs(Math.max(...ys) - Math.min(...ys) - 6) < 1e-9, "衿の帯の高さ＝太さ×2（折るため）");
  assert.equal(r.kimono.collarWidth, 3);
  const html = require("node:fs").readFileSync(__dirname + "/../index.html", "utf8");
  assert.ok(html.includes('id="inKimonoCollarW"'), "画面に衿の太さの入力がある");
});

test("着物: 裾と前あきの縦の縁だけ縫い代を多めにできる（三つ折り用）", () => {
  const sq = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
  const a = offsetPolygon(sq, 0.7), b = offsetPolygonVar(sq, [0.7, 0.7, 0.7, 0.7]);
  assert.ok(a.every((p, i) => Math.abs(p.x - b[i].x) < 1e-9 && Math.abs(p.y - b[i].y) < 1e-9), "一律の距離なら従来のオフセットと一致");
  const r = computePattern({ garment: "kimono", length: 10, kimonoHemAllowance: 1.5 });
  const body = r.pieces.find((p) => p.name.includes("身頃（右"));
  assert.ok(Math.abs(Math.max(...body.cutPts.map((p) => p.y)) - 11.5) < 1e-9, "後ろの裾は1.5cm");
  assert.ok(Math.abs(Math.min(...body.cutPts.map((p) => p.y)) + 11.5) < 1e-9, "前の裾も1.5cm");
  assert.ok(Math.abs(Math.min(...body.cutPts.map((p) => p.x)) - (Math.min(...body.pts.map((p) => p.x)) - 1.5)) < 1e-9, "右身頃の前あきの縦の縁は1.5cm");
  const bodyL = r.pieces.find((p) => p.name.includes("身頃（左"));
  assert.ok(Math.abs(Math.max(...bodyL.cutPts.map((p) => p.x)) - (Math.max(...bodyL.pts.map((p) => p.x)) + 1.5)) < 1e-9, "左身頃の前あきの縦の縁も1.5cm");
  const html = require("node:fs").readFileSync(__dirname + "/../index.html", "utf8");
  assert.ok(html.includes('id="inKimonoHemAllow"'), "画面に裾・前あきの縫い代の入力がある");
  // 三つ折り用の縁には二つ折り用（通常の縫い代）の裁ち切り線も併記される
  assert.equal(body.altLines.length, 3, "身頃は前あき縦＋前の裾＋後ろの裾の3辺を併記");
  assert.ok(body.altLines.some((l) => Math.abs(l.y1 - 10.7) < 1e-9 && Math.abs(l.y2 - 10.7) < 1e-9), "後ろ裾の二つ折り用の線は通常の縫い代0.7の位置");
  const plain = computePattern({ garment: "kimono", length: 10 });
  assert.ok(!plain.pieces.find((p) => p.id === "kbody").altLines, "三つ折り用の追加がないときは併記しない");
});

test("着物では効かない入力がグレーになる", () => {
  const app = require("node:fs").readFileSync(__dirname + "/../src/app.js", "utf8");
  assert.ok(app.includes('["inCollarW", "inNeckDepth", "inNeckDepthF", "inNeckDepthB", "inNeckRoundF"]'), "着物で効かない入力（衿の幅・深さ・丸み（前））をグレーにする");
  const html = require("node:fs").readFileSync(__dirname + "/../index.html", "utf8");
  assert.ok(html.includes(".dim"), "グレー表示のスタイルがある");
  // 実測でも裏付け: 深さ調整は着物の形を変えず、首回り（肩幅の自動調整）とゆとりは変える
  const sig = (r) => JSON.stringify(r.pieces.map((p) => p.pts));
  const base = computePattern({ garment: "kimono", length: 10 });
  assert.notEqual(sig(computePattern({ garment: "kimono", length: 10, neck: 30 })), sig(base), "首回りは首元の自動調整経由で着物に効く");
  assert.equal(sig(computePattern({ garment: "kimono", length: 10, neckDepthAdj: 1 })), sig(base), "深さ調整は着物に効かない");
  assert.notEqual(sig(computePattern({ garment: "kimono", length: 10, easePct: 25 })), sig(base), "ゆとり（身幅）は着物に効く");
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
  assert.ok(r.lengths.raglanDiff < 0.01, "ラグラン線の長さが合っていない");
});
