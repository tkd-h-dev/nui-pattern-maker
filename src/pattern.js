/**
 * ぬいぐるみ用Tシャツ型紙 — 型紙計算コア
 *
 * 仕様（2026-12-01 改訂）:
 * - 身頃は前・後で同形の1パーツ（ぬいは前後で体型が変わることが少ないため）。
 *   首ぐりも前後共通。身頃パーツを2枚作って使う。
 * - 袖は肩で分ける別袖（セットイン）。
 * - 袖ぐりは「身体の中心側へ凹んだカーブ」にする。
 *   最初の版は肩先→脇への1/4楕円で、カーブが外側（肩の角側）へ膨らんでしまい
 *   袖の付け根がうまく収まらなかった。
 *   改訂版は、肩点と脇点（どちらも脇の辺上）を結び、途中で中心側へ
 *   最も深く凹む曲線にする（docs/shape.md 参照）。
 * - 縫い合わせる辺の長さは必ず一致させる:
 *   袖山の弧長は、袖ぐり1周（身頃の袖ぐり弧×前後2枚）の長さに
 *   数値計算で一致させる（袖山の高さを二分探索で解く）。
 * - 寸法はすべて cm。座標は型紙の左上原点、yは下向き（SVGと同じ）。
 */
"use strict";

/* ---------- 小物 ---------- */
function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

function dist(a, b) { return Math.hypot(b.x - a.x, b.y - a.y); }

function polyLen(pts) {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += dist(pts[i - 1], pts[i]);
  return s;
}

function bbox(pts) {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const p of pts) {
    x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
  }
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
}

/** 半楕円の弧の点列（中心 cx,cy / 半幅 a / 深さ b / 角度 t0→t1） */
function ellipseArc(cx, cy, a, b, t0, t1, n) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = t0 + (t1 - t0) * i / n;
    pts.push({ x: cx + a * Math.cos(t), y: cy + b * Math.sin(t) });
  }
  return pts;
}
function halfEllipseLen(a, b) { return polyLen(ellipseArc(0, 0, a, b, 0, Math.PI, 64)); }

/** 多角形の外側オフセット（縫い代）。凹角でも破綻しにくいようミッターを制限する */
function offsetPolygon(pts, d) {
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    area += p.x * q.y - q.x * p.y;
  }
  const sgn = area >= 0 ? 1 : -1;
  const normal = (a, b) => {
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
    return { x: sgn * dy / len, y: -sgn * dx / len };
  };
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const prev = pts[(i - 1 + pts.length) % pts.length], cur = pts[i], next = pts[(i + 1) % pts.length];
    const n1 = normal(prev, cur), n2 = normal(cur, next);
    let ax = n1.x + n2.x, ay = n1.y + n2.y;
    const al = Math.hypot(ax, ay);
    if (al < 1e-6) { out.push({ x: cur.x + n1.x * d, y: cur.y + n1.y * d }); continue; }
    ax /= al; ay /= al;
    const cos = ax * n1.x + ay * n1.y;
    const scale = d / Math.max(cos, 0.34);
    out.push({ x: cur.x + ax * scale, y: cur.y + ay * scale });
  }
  return out;
}

/* ---------- 袖ぐり（中心側へ凹むカーブ） ---------- */
/**
 * 肩点 (0,0) から脇点 (0,depth) へ、中心側（+x方向）へ凹む曲線の点列を返す。
 * x(t) = scoop * sin^2(pi*t),  y(t) = depth * t   (t: 0→1)
 * - 両端では x=0（脇の辺上）で、接線は縦向き → 肩線／脇線へなめらかにつながる
 * - t=0.5 で凹みが最大（= scoop）になり、中心側へ最も食い込む
 * - 最初の版の1/4楕円（外側へ膨らむ）とは膨らむ向きが逆
 */
function armholeArc(depth, scoop, n = 32) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const s = Math.sin(Math.PI * t);
    pts.push({ x: scoop * s * s, y: depth * t });
  }
  return pts;
}

/** 3次ベジェ曲線の点列 */
function cubicBezier(p0, p1, p2, p3, n) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    pts.push({
      x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
      y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
    });
  }
  return pts;
}

/**
 * 袖山の点列（左脇下→山頂→右脇下。yは下向きで山頂が0）。
 *
 * 半楕円（半円状）ではなく、正規分布のように見える「ベル型」にする。
 * 人間用の袖山も、ぬい服の公開型紙（ぬいぺ・りんごぽん）もこの形で、
 * 半楕円とは次の点が違う（docs/shape.md 参照）:
 * - 頂点付近は接線が水平で、平らに近い（半楕円は頂点の曲率が最大で丸い）
 * - 下部（脇下側）に変曲点があり、上部は凸・下部はわずかに凹になる
 *   （半楕円は全体が凸で変曲点がない）
 * - 端部はほぼ垂直に袖下線へつながる
 * 片側を2本の3次ベジェ（上部＝頂点→変曲点、下部＝変曲点→脇下）で描き、
 * 左右対称にする（ぬい用は前後の非対称を省略してよい）。
 * 変曲点の位置: 高さは山の下から約30%、幅は端から約28%（初期値）。
 */
function sleeveCapArc(width, capHeight) {
  const hw = width / 2, H = capHeight;
  const top = { x: hw, y: 0 };
  const infl = { x: hw + hw * 0.72, y: H * 0.70 };   // 変曲点（右半分）
  const end = { x: width, y: H };                    // 右脇下
  const upper = cubicBezier(
    top,
    { x: top.x + hw * 0.45, y: 0 },                  // 頂点の接線は水平＝平らな頂上
    { x: infl.x - hw * 0.20, y: infl.y - H * 0.18 },
    infl, 24
  );
  const lower = cubicBezier(
    infl,
    { x: infl.x + hw * 0.06, y: infl.y + H * 0.20 }, // 変曲点からはほぼ縦に落ち、わずかに凹む
    { x: end.x, y: end.y - H * 0.25 },               // 端部は垂直に袖下へ
    end, 16
  );
  const right = [...upper, ...lower.slice(1)];       // 山頂→右脇下
  const left = right.slice(1).reverse().map((p) => ({ x: width - p.x, y: p.y })); // 左脇下→（山頂の手前まで）
  return [...left, ...right];
}

/**
 * 袖山の弧長が target になる capHeight を二分探索で解く。
 * 弧長は capHeight に対して単調増加（0 のとき width と一致）なので必ず解ける。
 */
function solveCapHeight(width, target, tol = 0.005) {
  if (target <= width) return 0;
  let lo = 0, hi = width;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    const len = polyLen(sleeveCapArc(width, mid, 48));
    if (Math.abs(len - target) < tol) return mid;
    if (len < target) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/* ---------- 型紙計算 ---------- */
const DEFAULTS = {
  // 基準サイズ = ユーザーのぬいの実寸（2026-12-08）
  chest: 28.5,      // 胴回り
  length: 6,        // 着丈
  neck: 20,         // 首回り
  arm: 8,           // 腕回り
  sleeveLength: 3,  // 袖丈（袖山頂点から袖口まで）
  easePct: 10,      // ゆとり %
  seamAllowance: 0.7,
  seamOn: true,
  // 形の調整値（比率）。形を変えたいときはまずここを触る
  armholeDepthRatio: 0.52, // 袖ぐり深さ = 腕回り(ゆとり後) × この比率
  scoopRatio: 0.10,        // 袖ぐりの中心側への凹み = 腕回り(ゆとり後) × この比率（ゆるやかなカーブにする。深くすると身頃がくびれて袖が付けられない）
  neckDepthRatio: 0.25,    // 首ぐり深さ = 首幅 × この比率（前後共通）
};

function computePattern(input = {}) {
  const o = { ...DEFAULTS, ...input };
  const B = clamp(o.chest, 10, 120);
  const L = clamp(o.length, 4, 60);
  const N = clamp(o.neck, 6, 80);
  const A = clamp(o.arm, 4, 50);
  const SL = clamp(o.sleeveLength, 2, 40);
  const ease = clamp(o.easePct, 0, 30);
  const sa = o.seamOn ? clamp(o.seamAllowance, 0.3, 2) : 0;
  const f = 1 + ease / 100;
  const Be = B * f, Ne = N * f, Ae = A * f;
  const warnings = [];

  const Wb = Be / 2; // 身頃幅（前・後とも同じ）
  const slope = clamp(Wb * 0.045, 0.4, 0.9); // 肩の傾斜

  /* 首ぐり（前後共通）: 半楕円の弧長が Ne/2（首回りの半分＝身頃1枚分）に
     一致するよう首幅の半分 neckA を解く */
  const neckDepthOf = (a) => a * o.neckDepthRatio * 2; // 深さ = 幅(2a) × 比率
  let neckA = Ne / 4;
  {
    let lo = 0.5, hi = Ne;
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      if (halfEllipseLen(mid, neckDepthOf(mid)) < Ne / 2) lo = mid; else hi = mid;
    }
    neckA = (lo + hi) / 2;
  }
  const maxA = Wb / 2 - 0.9; // 肩が最低0.9cm残る範囲
  let neckClamped = false;
  if (neckA > maxA) { neckA = Math.max(maxA, 1.2); neckClamped = true; }
  const neckW = neckA * 2, neckD = neckDepthOf(neckA);
  if (neckClamped) warnings.push("首回りが大きいため、肩幅を確保できるよう首ぐりを少し狭く調整しました。");

  /* 袖ぐり: 深さと、中心側への凹み */
  const depth = Ae * o.armholeDepthRatio;
  const scoop = Math.min(Ae * o.scoopRatio, Wb / 2 - 1); // 中心を越えない範囲
  const sideLen = L - slope - depth; // 脇線の長さ（脇点→裾、縦まっすぐ）
  if (sideLen < 1.5) warnings.push(`着丈に対して袖ぐりが深く、脇がほとんど残りません（縦 ${Math.max(sideLen, 0).toFixed(1)}cm）。着丈を長くするか、腕回りを小さくすると縫いやすくなります。`);

  /* --- 身頃（前後同形・1パーツ） ---
     輪郭: 首ぐり右端 → 右肩 → 右袖ぐり（中心側へ凹む）→ 右脇 → 裾 → 左脇
           → 左袖ぐり → 左肩 → 首ぐり左端 → 首ぐり弧 → 閉じる */
  const cx = Wb / 2;
  const arcR = armholeArc(depth, scoop); // 左袖ぐり用（肩→脇、xは中心側への食い込み量）
  const bodyPts = [];
  bodyPts.push({ x: cx + neckA, y: 0 });            // 首ぐり右端
  bodyPts.push({ x: Wb, y: slope });                // 右肩点
  for (let i = 1; i < arcR.length; i++) {           // 右袖ぐり: 肩点→脇点（中心側へ凹む）
    bodyPts.push({ x: Wb - arcR[i].x, y: slope + arcR[i].y });
  }
  bodyPts.push({ x: Wb, y: L });                    // 右脇点は (Wb, slope+depth)、そこから裾へ縦
  bodyPts.push({ x: 0, y: L });                     // 裾
  for (let i = arcR.length - 1; i >= 1; i--) {      // 左袖ぐり: 脇点→肩点
    bodyPts.push({ x: arcR[i].x, y: slope + arcR[i].y });
  }
  bodyPts.push({ x: 0, y: slope });                 // 左肩点（arcのi=0相当）
  bodyPts.push({ x: cx - neckA, y: 0 });            // 首ぐり左端
  const neckArc = ellipseArc(cx, 0, neckA, neckD, Math.PI, 0, 24); // 首ぐり（左→右、下へ膨らんで戻る）
  for (let i = 1; i < neckArc.length - 1; i++) bodyPts.push(neckArc[i]); // 両端は既にある点と重なるので除く

  const armholeLen = polyLen(arcR);        // 身頃1枚の袖ぐり弧（片側）
  const armholeLoopLen = armholeLen * 2;   // 袖ぐり1周 = 前身頃の弧 + 後身頃の弧

  /* --- 袖（別袖・セットイン） ---
     袖山の弧長が袖ぐり1周と一致するよう、袖山の高さを解く */
  const Ws = Ae; // 袖幅（出来上がり腕回り）
  const capHeight = solveCapHeight(Ws, armholeLoopLen);
  const capPts = sleeveCapArc(Ws, capHeight);
  const capLen = polyLen(capPts);
  const taper = Ws * 0.07;
  const sleevePts = [
    ...capPts,
    { x: Ws - taper, y: SL },
    { x: taper, y: SL },
  ];
  if (SL - capHeight < 1.5) warnings.push("袖丈に対して袖山が高いため、袖の直線部分がほとんどありません。袖丈を長くすると作りやすくなります。");

  const pieces = [
    {
      id: "body", name: "身頃（前・後 同形）", count: "2枚（前1枚・後1枚、同じ型紙）",
      pts: bodyPts, fill: "#fbe7df",
      grainX: cx, grainY0: slope + depth + 1.2, grainY1: L - 2.2, labelY: L - 1.05,
      notches: [
        { x: scoop, y: slope + depth / 2 },        // 左袖ぐりの合印（凹みの最深点）
        { x: Wb - scoop, y: slope + depth / 2 },   // 右袖ぐりの合印
      ],
    },
    {
      id: "sleeve", name: "袖", count: "2枚（左右反転）",
      pts: sleevePts, fill: "#fdf0d3",
      grainX: Ws / 2, grainY0: capHeight + 0.9, grainY1: SL - 1.7, labelY: SL - 0.75,
      notches: [
        { x: Ws / 2, y: 0 }, // 袖山頂点の合印（肩線に合わせる）
        capPts[12], capPts[36], // 袖山を4等分した位置の合印
      ],
    },
  ];
  for (const p of pieces) {
    p.cutPts = sa > 0 ? offsetPolygon(p.pts, sa) : null;
    p.bb = bbox(p.cutPts || p.pts);
    p.bbF = bbox(p.pts);
  }

  return {
    inputs: { B, L, N, A, SL, ease, sa },
    Be, Ne, Ae, Wb, Ws, slope,
    neckW, neckD,
    armhole: { depth, scoop, lenPerPiece: armholeLen, loopLen: armholeLoopLen, arcPoints: arcR },
    sleeve: { capHeight, capLen },
    lengths: {
      armholeLoop: armholeLoopLen,
      sleeveCap: capLen,
      capDiff: Math.abs(capLen - armholeLoopLen),
      side: sideLen,
      shoulder: Math.hypot(Wb / 2 - neckA, slope),
    },
    pieces, warnings,
  };
}

/* ブラウザ（global）と Node（module）の両方で使えるようにする */
if (typeof module !== "undefined" && module.exports) {
  module.exports = { computePattern, armholeArc, sleeveCapArc, solveCapHeight, polyLen, offsetPolygon, DEFAULTS };
}
if (typeof window !== "undefined") {
  window.NuiPattern = { computePattern, armholeArc, sleeveCapArc, solveCapHeight, polyLen, offsetPolygon, DEFAULTS };
}
