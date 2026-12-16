/**
 * ぬい服パターンナー — 型紙計算コア
 *
 * 寸法（首回り・胴回り・腕回り・着丈・袖丈）を入力すると、実寸の型紙
 * パーツ（輪郭・縫い目・合印・ガイド）を計算する。DOMには触らない純粋な
 * 計算だけを行い、ブラウザ表示（app.js）・PDF出力（pdf.js）・Nodeの
 * テストで同じコードを共有する。
 *
 * 作れるもの:
 * - Tシャツ: ラグラン袖。対象のぬいは肩がなく頭と胴が丸くつながり、
 *   腕が真横に出ている体型のため、肩の縫い目を取るセットインではなく
 *   ラグランをベースにする（docs/shape.md 参照）。前身頃は1枚、
 *   後身頃は背中の真ん中で左右に分けてマジックテープの重なり代を持つ。
 *   衿オプション（丸衿／レギュラーカラー）あり。
 * - ワンピース: 身頃の裾をウエストとして、ギャザーまたは
 *   サーキュラー（半分・輪）のスカートを付ける。
 * - 着物: 前で重ねて留める形。身頃は肩で折る前後一体型（肩線なし）で、
 *   おくみは布一体のまま5mmつまんで縫い目らしくする。ぬいの形
 *   （座り＝末広がり／立ち＝筒型）で脇線の形が変わる。
 *
 * 共通の約束:
 * - 縫い合わせる辺の長さは必ず一致させる（ラグラン線、衿ぐり1周、
 *   袖付け、ウエストなど。数値計算で解いて合わせる）。
 * - 寸法はすべて cm。座標は型紙の左上原点、yは下向き（SVGと同じ）。
 * - 形の調整値は DEFAULTS と各ビルダー内の定数に置き、理由をコメントする。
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

/** a→b の直線を n 分割した点列（両端を含む） */
function linePts(a, b, n = 6) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    pts.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  }
  return pts;
}

/** 3次ベジェ曲線の点列（両端を含む） */
function cubicBez(p0, c1, c2, p1, n) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    pts.push({
      x: u * u * u * p0.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * p1.x,
      y: u * u * u * p0.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * p1.y,
    });
  }
  return pts;
}

/** 多角形の外側オフセット（縫い代）。辺ごとに距離を変えられる版。
 *  頂点は前後の辺のオフセット直線の交点。凹角でも破綻しにくいようミッターを制限する */
function offsetPolygonVar(pts, dists) {
  const n = pts.length;
  let area = 0;
  for (let i = 0; i < n; i++) {
    const p = pts[i], q = pts[(i + 1) % n];
    area += p.x * q.y - q.x * p.y;
  }
  const sgn = area >= 0 ? 1 : -1;
  const normals = [];
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
    normals.push({ x: sgn * dy / len, y: -sgn * dx / len });
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    const cur = pts[i];
    const n1 = normals[(i - 1 + n) % n], n2 = normals[i];
    const d1 = dists[(i - 1 + n) % n], d2 = dists[i];
    const det = n1.x * n2.y - n1.y * n2.x;
    let ux, uy;
    if (Math.abs(det) < 1e-9) { ux = n1.x * (d1 + d2) / 2; uy = n1.y * (d1 + d2) / 2; }
    else {
      ux = (d1 * n2.y - n1.y * d2) / det;
      uy = (n1.x * d2 - d1 * n2.x) / det;
    }
    const ul = Math.hypot(ux, uy), lim = Math.max(d1, d2) / 0.34;
    if (ul > lim && ul > 0) { ux *= lim / ul; uy *= lim / ul; }
    out.push({ x: cur.x + ux, y: cur.y + uy });
  }
  return out;
}
function offsetPolygon(pts, d) { return offsetPolygonVar(pts, pts.map(() => d)); }

/** 裁ち切り線の小さなループ（自己交差）を取り除く。
 *  丸衿の前端のように曲率半径が縫い代より小さい場所では、オフセット線が
 *  折れ返って小さなループを作る。交点で切り取って単純な輪郭に戻す。 */
function removeLoops(pts) {
  let out = pts;
  for (let guard = 0; guard < 20; guard++) {
    const n = out.length;
    let found = null;
    for (let i = 0; i < n && !found; i++) {
      for (let j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue;
        const a = out[i], b = out[(i + 1) % n], c = out[j], d = out[(j + 1) % n];
        const rx = b.x - a.x, ry = b.y - a.y, sx = d.x - c.x, sy = d.y - c.y;
        const det = rx * sy - ry * sx;
        if (Math.abs(det) < 1e-12) continue;
        const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / det;
        const u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / det;
        if (t > 0 && t < 1 && u > 0 && u < 1) { found = { i, j, pt: { x: a.x + rx * t, y: a.y + ry * t } }; break; }
      }
    }
    if (!found) break;
    out = [...out.slice(0, found.i + 1), found.pt, ...out.slice(found.j + 1)];
  }
  return out;
}

/* 縫い合わせの対応を色で示すための縫い目種別。
   パーツ自体は白地にし、縫い合わせる線同士を同じ色で描く（2026-12-08 追加）。 */
const SEAM_TYPES = {
  raglan: { label: "ラグラン線（身頃 ⇔ 袖）", color: "#2563eb" },
  side: { label: "脇線（前身頃 ⇔ 後身頃）", color: "#16a34a" },
  under: { label: "袖下線（袖どうし）", color: "#ea580c" },
  neck: { label: "首ぐり（前・後・袖がつながる）", color: "#9333ea" },
  back: { label: "背中の合わせ", color: "#db2777" },
  waist: { label: "ウエスト（身頃 ⇔ スカート）", color: "#ca8a04" },
  attach: { label: "袖付け（身頃 ⇔ 袖）", color: "#0e7490" },
};
const seam = (type, pts) => ({ type, color: SEAM_TYPES[type].color, pts });

/* ---------- 既定値 ---------- */
const DEFAULTS = {
  // 基準サイズ = ユーザーのぬいの実寸（2026-12-08）
  chest: 28.5,      // 胴回り
  length: 6,        // 着丈
  neck: 20,         // 首回り
  arm: 8,           // 腕回り
  sleeveLength: 3,  // 袖丈（脇の下から袖口まで）
  easePct: 10,      // ゆとり %（身幅側: 胴回り・首回りに効く）
  armEasePct: 10,   // 袖のゆとり %（腕回りだけに効く。腕を動かしやすくしたいとき身幅より大きくする）
  seamAllowance: 0.7,
  seamOn: true,
  // 形の調整値。形を変えたいときはまずここを触る
  raglanDepthRatio: 0.45, // 脇の深さ（首元から脇までの縦）= 腕回り(ゆとり後) × この比率
  neckDepthRatio: 0.20,   // 首ぐり深さ = 首幅 × この比率（前後共通。深くすると衿が開きすぎる）
  neckDepthAdj: 0,        // 首ぐりの深さの微調整 cm（前後共通。＋で深く、−で浅く。画面から変更可）
  neckRoundness: 0.35,    // 衿ぐりの丸み（前後共通。ベジェ制御点の寄せ具合。大きいほど端がなだらかで丸い。画面から変更可）
  neckDepthAdjF: 0,       // 前だけの深さ調整 cm（共通に上乗せ）
  neckDepthAdjB: 0,       // 後ろだけの深さ調整 cm（共通に上乗せ）
  neckRoundnessF: 0,      // 前だけの丸みの上乗せ（−0.3〜+0.3）
  neckRoundnessB: 0,      // 後ろだけの丸みの上乗せ（−0.3〜+0.3）
  sleeveTopWidth: 1.0,    // 袖の上辺（首側）の幅 cm。小さいほど首元に集まる
  velcroOverlap: 1.5,     // 後身頃の重なり代の幅（左右が重なる帯の幅）cm。マジックテープ用
  garment: "tshirt",      // "tshirt" | "gather"（ワンピース＋ギャザー）| "circle"（ワンピース＋サーキュラー）| "kimono"（着物・前で重ねて留める）
  yuki: 12,               // 裄丈 cm（着物用: 首の後ろ中心から袖口まで。袖の長さ未指定時の換算用）
  kimonoSleeveLength: null, // 袖の長さ cm（着物用: 脇から袖口まで。指定時は裄丈より優先）
  kimonoCollarWidth: null, // 衿の太さ cm（着物用: 仕上がり幅。未指定時は衿の幅で代用）
  kimonoHemAllowance: null, // 裾・前あきの縫い代 cm（着物用: 三つ折りする縁だけ。未指定時は通常の縫い代）
  kimonoShape: "sitting", // ぬいの形（着物用）: "sitting"（座り・末広がり）| "standing"（立ち・筒型）
  sleeveDrop: 5,          // 袖丈（袂の長さ）cm（着物用: 肩から袂の下まで）
  skirtLength: 6,         // スカート丈 cm（ウエストから裾まで）
  gatherRatio: 1.5,       // ギャザー倍率（スカートの布幅 = ウエスト周り × この倍率）
  circleAngle: 360,       // サーキュラースカートの広がり角度（度）: 360=全円 270=3/4円 180=半円 90=1/4円
  collar: "none",         // 衿: "none" | "round"（丸衿）| "regular"（レギュラーカラー）
  collarWidth: 1.8,       // 衿の幅 cm（丸衿=衿幅、レギュラー=台衿＋上衿の合計）
  roundTaper: 2.2,        // 丸衿のカーブ cm（前端から何cm手前で細くなり始めるか。大きいほどなだらかで長いカーブ）
};

/* ---------- ラグラン身頃・袖（Tシャツ／ワンピース共通） ---------- */
function buildRaglanPieces(ctx) {
  const { cx, neckA, Wb, D, L, neckArcF, neckArcB, neckDB, Ws, dropS, cuffY, taperX, ov, ragR, ragL, sRagR, sRagL, topHalf } = ctx;

  /* 身頃（前後同形・1パーツ）
     輪郭: 首ぐり右端 →（ラグラン線）→ 右脇 → 裾 → 左脇 →（ラグラン線）
           → 首ぐり左端 → 首ぐり弧 → 閉じる */
  const bodyPts = [];
  bodyPts.push({ x: cx + neckA, y: 0 });                 // 首ぐり右端
  for (let i = 1; i < ragR.length; i++) bodyPts.push(ragR[i]); // 右ラグラン線 → 右脇 (Wb, D)
  bodyPts.push({ x: Wb, y: L });                          // 右脇 → 裾
  bodyPts.push({ x: 0, y: L });                           // 裾
  for (let i = 0; i < ragL.length; i++) bodyPts.push(ragL[i]); // 左脇 (0, D) → 左ラグラン線 → 首ぐり左端
  for (let i = 1; i < neckArcF.length - 1; i++) bodyPts.push(neckArcF[i]); // 前の首ぐり弧（両端は既にある点と重なるので除く）

  /* 後身頃（背中の真ん中で左右に分割・マジックテープ用）
     後身頃は bodyPts と同じ輪郭を、中心（x=cx）で左右に分ける。
     各半分は中心を ov だけ越える重なり代を持ち、閉じたとき左右が
     幅 velcroOverlap の帯で重なる。その帯にマジックテープを付ける。
     右半分は左半分の鏡像なので、型紙としては左右対称。 */
  const yArcAt = (x) => { // 後ろの首ぐり曲線の x における y（サンプル間の線形補間）
    for (let i = 1; i < neckArcB.length; i++) {
      if (neckArcB[i].x >= x) {
        const p = neckArcB[i - 1], q = neckArcB[i];
        const t = q.x === p.x ? 0 : (x - p.x) / (q.x - p.x);
        return p.y + (q.y - p.y) * t;
      }
    }
    return neckArcB[neckArcB.length - 1].y;
  };
  const backLeftPts = [];
  backLeftPts.push({ x: cx + ov, y: yArcAt(cx + ov) });        // 中心側の辺の上端（首ぐり弧の上）
  backLeftPts.push({ x: cx + ov, y: L });                       // 中心側の辺 → 裾
  backLeftPts.push({ x: 0, y: L });                             // 裾
  for (let i = 0; i < ragL.length; i++) backLeftPts.push(ragL[i]); // 左脇 (0, D) → 左ラグラン線 → 首ぐり左端
  for (let i = 1; i < neckArcB.length; i++) {                    // 後ろの首ぐり弧（左端→中心→重なり代の端の手前まで）
    if (neckArcB[i].x >= cx + ov - 1e-9) break;
    backLeftPts.push(neckArcB[i]);
  }
  const backRightPts = backLeftPts.map((p) => ({ x: Wb - p.x, y: p.y })).reverse(); // 鏡像（巻き方向も戻す）

  /* 袖（ラグラン・左右対称の1パーツ）
     輪郭: 上辺左端 → 上辺右端 →（ラグラン線）→ 右脇 → 袖口右 → 袖口左
           → 左脇 →（ラグラン線）→ 上辺左端
     袖丈は脇の下から袖口までの長さ。袖口は付け根より少し細くするが、
     腕（実寸）が通る幅は確保する（taperX は computePattern 側で決める）。 */
  const T1 = { x: Ws / 2 - topHalf, y: 0 }, T2 = { x: Ws / 2 + topHalf, y: 0 };
  const U1 = { x: 0, y: dropS }, U2 = { x: Ws, y: dropS };
  const sleevePts = [];
  sleevePts.push(T1, T2);
  for (let i = 1; i < sRagR.length; i++) sleevePts.push(sRagR[i]); // 右ラグラン線 → 右脇
  sleevePts.push({ x: Ws - taperX, y: cuffY });                    // 右袖口
  sleevePts.push({ x: taperX, y: cuffY });                         // 左袖口
  sleevePts.push(U1);                                              // 左脇
  for (let i = 1; i < sRagL.length - 1; i++) sleevePts.push(sRagL[i]); // 左ラグラン線（両端は既にある点と重なるので除く）

  const backLeftNeck = backLeftPts.slice(3 + ragL.length).concat([backLeftPts[0]]); // 後身頃（左）の首ぐり部分
  const backLeftSeams = [
    seam("raglan", ragL),
    seam("side", [{ x: 0, y: D }, { x: 0, y: L }]),
    seam("neck", backLeftNeck),
    seam("back", [backLeftPts[0], backLeftPts[1]]), // 中心側の辺（テープで合わせる）
  ];
  const mirrorSeams = (seams) => seams.map((s) => ({ ...s, pts: s.pts.map((p) => ({ x: Wb - p.x, y: p.y })) }));

  const bodyGrain = { grainY0: D + 0.5, grainY1: Math.min(Math.max(D + 0.9, L - 2.0), L - 1.15), labelY: L - 0.8 };
  return [
    {
      id: "body", name: "身頃（前）", count: "1枚",
      pts: bodyPts, fill: "#ffffff",
      grainX: cx, ...bodyGrain,
      seams: [
        seam("raglan", ragR), seam("raglan", ragL),
        seam("side", [{ x: Wb, y: D }, { x: Wb, y: L }]), seam("side", [{ x: 0, y: L }, { x: 0, y: D }]),
        seam("neck", neckArcF),
      ],
      notches: [
        { x: (cx + neckA + Wb) / 2, y: D / 2 },   // 右ラグラン線の中点（合印）
        { x: (cx - neckA) / 2, y: D / 2 },        // 左ラグラン線の中点（合印）
        { x: Wb, y: D }, { x: 0, y: D },          // 脇の点
      ],
    },
    {
      id: "back", name: "後身頃（左）", count: "1枚",
      pts: backLeftPts, fill: "#ffffff",
      grainX: (cx + ov) / 2, ...bodyGrain,
      guides: [{ x1: cx, y1: neckDB, x2: cx, y2: L }], // 本当の中心線（重なり代の目安）
      seams: backLeftSeams,
      notches: [
        { x: (cx - neckA) / 2, y: D / 2 },        // 左ラグラン線の中点（合印）
        { x: 0, y: D },                           // 脇の点
        { x: cx + ov, y: (yArcAt(cx + ov) + L) / 2 }, // 中心側の辺の中点（テープ位置の目安）
      ],
    },
    {
      id: "back", name: "後身頃（右）", count: "1枚",
      pts: backRightPts, fill: "#ffffff",
      grainX: Wb - (cx + ov) / 2, ...bodyGrain,
      guides: [{ x1: cx, y1: neckDB, x2: cx, y2: L }], // 本当の中心線（重なり代の目安）
      seams: mirrorSeams(backLeftSeams),
      notches: [
        { x: Wb - (cx - neckA) / 2, y: D / 2 },   // 右ラグラン線の中点（合印）
        { x: Wb, y: D },                          // 脇の点
        { x: cx - ov, y: (yArcAt(cx + ov) + L) / 2 }, // 中心側の辺の中点（テープ位置の目安）
      ],
    },
    {
      id: "sleeve", name: "袖（ラグラン）", count: "2枚（同じ向きで2枚）",
      pts: sleevePts, fill: "#ffffff",
      grainX: Ws / 2, grainY0: dropS + 0.6, grainY1: cuffY - 1.5, labelY: cuffY - 0.7,
      seams: [
        seam("raglan", sRagR), seam("raglan", sRagL),
        seam("under", [{ x: Ws, y: dropS }, { x: Ws - taperX, y: cuffY }]),
        seam("under", [{ x: taperX, y: cuffY }, { x: 0, y: dropS }]),
        seam("neck", [T1, T2]),
      ],
      notches: [
        { x: Ws / 2, y: 0 },                       // 上辺の中心（首元側の合印）
        { x: (T2.x + Ws) / 2, y: dropS / 2 },      // 右ラグラン線の中点（合印）
        { x: T1.x / 2, y: dropS / 2 },             // 左ラグラン線の中点（合印）
        U1, U2,                                    // 脇の点
      ],
    },
  ];
}

/* ---------- ワンピースのスカート ----------
   身頃の裾＝ウエストとして、そこにスカートを付ける。着丈がウエスト位置になる。
   ウエスト1周（仕上がり）は「前 Wb ＋ 後ろ (cx+ov)×2 ＝ Be ＋ 重なり代」で、
   スカート側も同じ長さ（＋重なり代）で作り、背中の開きは身頃から続く。 */
function addSkirt(ctx, pieces) {
  const { o, Be, L, sa } = ctx;
  const skirtLen = clamp(o.skirtLength, 2, 40);
  const front = pieces.find((p) => p.id === "body");
  front.seams.push(seam("waist", [{ x: ctx.Wb, y: L }, { x: 0, y: L }]));
  for (const b of pieces.filter((p) => p.id === "back")) {
    const hem = b.pts.filter((p) => Math.abs(p.y - L) < 1e-9);
    b.seams.push(seam("waist", hem));
  }
  if (o.garment === "gather") {
    /* ギャザースカート: 長方形1枚をぐるりと巻く。上辺をギャザーで寄せて
       ウエストに合わせる。両端が背中の開き（片側が重なり代のフラップ）。 */
    const ratio = clamp(o.gatherRatio, 1.2, 3.5);
    const flatW = (Be + o.velcroOverlap) * ratio;
    const q = (frac) => Be * frac * ratio; // 身頃の1/4位置に対応する目安（左端＝背中心から）
    pieces.push({
      id: "skirt", name: "スカート（ギャザー）", count: "1枚",
      pts: [{ x: 0, y: 0 }, { x: flatW, y: 0 }, { x: flatW, y: skirtLen }, { x: 0, y: skirtLen }],
      fill: "#ffffff",
      grainX: q(0.5), grainY0: 0.8, grainY1: Math.max(1.4, skirtLen - 1.8), labelY: skirtLen - 0.9,
      guides: [{ x1: q(1), y1: 0, x2: q(1), y2: skirtLen }], // 重なり代フラップの始まり
      seams: [
        seam("waist", [{ x: 0, y: 0 }, { x: flatW, y: 0 }]),
        seam("back", [{ x: 0, y: skirtLen }, { x: 0, y: 0 }]),
        seam("back", [{ x: flatW, y: 0 }, { x: flatW, y: skirtLen }]),
      ],
      notches: [0.25, 0.5, 0.75, 1].map((fr) => ({ x: q(fr), y: 0 })), // 脇・前中心・脇・背中心の目安
    });
    return { len: skirtLen, ratio, flatWidth: flatW };
  }
  /* サーキュラースカート: 左右対称なので半分だけの型紙にし、前中心を
     輪（布を折って取る）にする。内円の弧長（半分）が（ウエスト＋
     重なり代）/2 になるよう内半径 r = (Be＋重なり代)/Φ。
     背中心に切り込み（スリット）が入り、閉じると両端が重なり代ぶん重なる
     （身頃のマジックテープの重なりと揃う）。脇の位置は合印で示す。
     前中心は φ=π/2（下向き、y は下向き）で、ここが輪の折り線。 */
  const angleDeg = clamp(o.circleAngle, 45, 360);
  const Phi = (angleDeg * Math.PI) / 180; // 広がり角度（ラジアン）
  const rIn = (Be + o.velcroOverlap) / Phi;
  const R = rIn + skirtLen;
  const C = { x: R, y: R };
  const P = (rho, phi) => ({ x: C.x + rho * Math.cos(phi), y: C.y + rho * Math.sin(phi) });
  const FC = Math.PI / 2; // 前中心＝輪の折り線の方向
  const a0 = FC - Phi / 2; // 背中心（スリット）側の端
  const NS = 48;
  const inner = [], outer = [];
  for (let i = 0; i <= NS; i++) {
    const phi = a0 + ((FC - a0) * i) / NS;
    inner.push(P(rIn, phi)); outer.push(P(R, phi));
  }
  const omega = o.velcroOverlap / rIn; // 重なり代ぶんの角度（ガイド線の位置）
  const gA = P(rIn, a0 + omega), gB = P(R, a0 + omega);
  const phiM = (a0 + FC) / 2; // 布目・ラベルの目安（扇の中ほど）
  pieces.push({
    id: "skirt", name: "スカート（サーキュラー）", count: "半分・輪で1枚",
    pts: [...inner, ...[...outer].reverse()],
    fill: "#ffffff",
    grainX: P((rIn + R) / 2, phiM).x, grainY0: P((rIn + R) / 2, phiM).y - skirtLen / 3, grainY1: P((rIn + R) / 2, phiM).y + skirtLen / 3, labelY: P(R - 1.0, phiM).y,
    seams: [
      seam("waist", inner),
      seam("back", [inner[0], outer[0]]),
    ],
    fold: { from: inner[NS], to: outer[NS] }, // 輪の折り線（前中心）
    foldFix: [ // 折り線上の裁ち切り点は縫い代ぶん内・外にずらすだけ（折り線からはみ出さない）
      { i: NS, pt: P(rIn - sa, FC) },
      { i: NS + 1, pt: P(R + sa, FC) },
    ],
    guides: [{ x1: gA.x, y1: gA.y, x2: gB.x, y2: gB.y }], // 閉じたときに反対側の端が届く位置（重なり代の目安）
    notches: [P(rIn, a0 + (Be / 4) / rIn)], // 脇の目安
  });
  return { len: skirtLen, rIn, R, angleDeg };
}

/* ---------- 衿（オプション: 丸衿／レギュラーカラー） ----------
   衿ぐり1周（前弧＋袖の上辺＋後弧＋袖の上辺）の半分を1枚とし、左右2枚で付ける。
   背中心で開き（身頃の開きと続く）、前中心で左右が合う。
   平らに置いた製図（衿の付け線）: 後ろ弧（中心→端）→ 袖の上辺 → 前弧（端→中心）
   をつないだ曲線を内側の線とし、幅ぶん外側へ広げた線を外側の線とする。
   外側の法線は、肩の角で急に折れないよう前後の点からなだらかに取る。 */
function addCollar(ctx, pieces) {
  const { o, cx, neckArcF, neckArcB } = ctx;
  const stw = o.sleeveTopWidth;
  const cw = clamp(o.collarWidth, 0.8, 4);
  const half = Math.floor(neckArcF.length / 2); // 弧の中心のインデックス
  /* 付け線は接線が連続するようにつなぐ（肩の所でヘアピン状に折れると
     付け線も外側の線も破綻するため）:
     後ろ弧（中心→端）の端の接線方向に袖の上辺ぶん進み、そこへ前弧の端を
     接線をそろえて回転接続し、前弧を端→中心へたどる。 */
  const backHalf = neckArcB.slice(half).map((p) => ({ x: p.x - cx, y: p.y })); // 後ろ弧: 中心→右端
  const bEnd = backHalf[backHalf.length - 1], bPrev = backHalf[backHalf.length - 2];
  const bl = Math.hypot(bEnd.x - bPrev.x, bEnd.y - bPrev.y) || 1;
  const dS = { x: (bEnd.x - bPrev.x) / bl, y: (bEnd.y - bPrev.y) / bl }; // 袖の上辺の方向
  const sleeveEnd = { x: bEnd.x + dS.x * stw, y: bEnd.y + dS.y * stw };
  const frontRaw = neckArcF.slice(half).map((p) => ({ x: p.x - cx, y: -p.y })); // 前弧: 中心→右端（反対側へ）
  const fEnd = frontRaw[frontRaw.length - 1], fPrev = frontRaw[frontRaw.length - 2];
  const fl2 = Math.hypot(fEnd.x - fPrev.x, fEnd.y - fPrev.y) || 1;
  const tF = { x: (fEnd.x - fPrev.x) / fl2, y: (fEnd.y - fPrev.y) / fl2 }; // 前弧の端の接線（中心→端）
  const ang = Math.atan2(dS.y, dS.x) - Math.atan2(-tF.y, -tF.x); // 端→中心の進行方向を dS にそろえる回転
  const ca = Math.cos(ang), sa2 = Math.sin(ang);
  const frontTravel = frontRaw.map((p) => {
    const vx = p.x - fEnd.x, vy = p.y - fEnd.y;
    return { x: sleeveEnd.x + vx * ca - vy * sa2, y: sleeveEnd.y + vx * sa2 + vy * ca };
  }).reverse(); // 端→中心
  const innerRaw = [...backHalf, sleeveEnd, ...frontTravel.slice(1)];
  /* 付け線を Catmull-Rom で3倍に刻み直す。元の点間隔（約0.33cm）のままだと、
     丸衿の前端の絞り込み（最後の1.3cmで幅が細くなる部分）が4点ほどで
     描かれてカクカクしてしまう（2026-12-16 ユーザー指摘）。 */
  const inner = [];
  for (let i = 0; i < innerRaw.length - 1; i++) {
    const p0 = innerRaw[Math.max(0, i - 1)], p1 = innerRaw[i], p2 = innerRaw[i + 1], p3 = innerRaw[Math.min(innerRaw.length - 1, i + 2)];
    for (let j = 0; j < 3; j++) {
      const t = j / 3, t2 = t * t, t3 = t2 * t;
      inner.push({
        x: 0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
        y: 0.5 * (2 * p1.y + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
      });
    }
  }
  inner.push(innerRaw[innerRaw.length - 1]);
  const notchIdx = half * 3; // 衿ぐり端（肩の位置）は刻み直し後のこの位置
  // 累積長と、広い窓で取った接線→外向き法線
  const cum = [0];
  for (let i = 1; i < inner.length; i++) cum.push(cum[i - 1] + Math.hypot(inner[i].x - inner[i - 1].x, inner[i].y - inner[i - 1].y));
  const totalLen = cum[cum.length - 1];
  const at = (s) => { // 弧長 s の位置の点
    let j = 1; while (j < cum.length - 1 && cum[j] < s) j++;
    const t = (s - cum[j - 1]) / Math.max(cum[j] - cum[j - 1], 1e-9);
    return { x: inner[j - 1].x + (inner[j].x - inner[j - 1].x) * t, y: inner[j - 1].y + (inner[j].y - inner[j - 1].y) * t };
  };
  const outerAt = (i, w) => {
    const s = cum[i], s0 = Math.max(0, s - 0.9), s1 = Math.min(totalLen, s + 0.9);
    const p0 = at(s0), p1 = at(s1);
    let tx = p1.x - p0.x, ty = p1.y - p0.y;
    const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
    return { x: inner[i].x - ty * w, y: inner[i].y + tx * w }; // 進行方向の右側が外側
  };
  const isRound = o.collar === "round";
  const taperLen = clamp(Number.isFinite(o.roundTaper) ? o.roundTaper : 2.2, 0.3, 4); // 丸衿のカーブの長さ
  const outer = inner.map((p, i) => {
    let w = cw;
    if (isRound) { // 丸衿: 前中心に向けて幅をなだらかに細く（先端は少し残して、下の円弧で丸くつなぐ）
      const remain = totalLen - cum[i];
      if (remain < taperLen) { const t = Math.max(remain / taperLen, 0); w = cw * (0.20 + 0.80 * (t * t * (3 - 2 * t))); }
    }
    return outerAt(i, w);
  });
  const standH = isRound ? 0 : Math.min(0.7, cw * 0.32); // レギュラーの台衿の高さ
  const foldLine = isRound ? null : inner.map((p, i) => outerAt(i, standH));
  /* レギュラーの前端は斜めに切って襟先を作る（2026-12-16 ユーザー指摘
     「あきが足りない」）。前端を帯と直角に切ると、左右の前端が前中心で
     ほぼ平行に合って開きがほぼ0°になり、レギュラーカラーらしくならない
     （標準は開き75〜90°・襟先70〜75mm。人間用ワイシャツの定義）。
     台衿の前端は直角のまま、折り線の前端から外側の線を後ろへずらした
     点（襟先）へ斜めにつなぐ。ずらし量は、前端の辺が垂線から40°
     （開き約80°）傾く量にする。襟先の長さはその斜辺の長さ。 */
  let outline = [...inner, ...[...outer].reverse()];
  if (isRound) {
    /* 前端を丸くする（2026-12-16 ユーザー指摘「前の繋がる部分が角ばっている」）。
       従来は前端の辺を直線で切っていたため平らで角のある先端になっていた。
       外側の先端から内側の前端へ、前に膨らむ半円弧でつなぐ。 */
    const tipO = outer[outer.length - 1], tipI = inner[inner.length - 1];
    const mx = (tipO.x + tipI.x) / 2, my = (tipO.y + tipI.y) / 2;
    const R = Math.hypot(tipO.x - tipI.x, tipO.y - tipI.y) / 2 || 0.01;
    const ux = (tipO.x - mx) / R, uy = (tipO.y - my) / R;
    const pPrev = inner[inner.length - 2];
    let tx = tipI.x - pPrev.x, ty = tipI.y - pPrev.y; // 前向きの接線
    const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
    const dot = ux * tx + uy * ty; tx -= dot * ux; ty -= dot * uy; // u に直交化
    const tl2 = Math.hypot(tx, ty) || 1; tx /= tl2; ty /= tl2;
    const cap = [];
    for (let k = 4; k >= 1; k--) {
      const ph = (Math.PI * k) / 5;
      cap.push({ x: mx + R * (Math.cos(ph) * ux + Math.sin(ph) * tx), y: my + R * (Math.cos(ph) * uy + Math.sin(ph) * ty) });
    }
    outline = [...inner, ...cap, ...[...outer].reverse()];
  }
  let pointLen = null, opening = null;
  if (!isRound) {
    const leafW = cw - standH;
    const shift = Math.min(leafW * Math.tan((40 * Math.PI) / 180), totalLen * 0.3);
    // 外側の線の前端から shift だけ後ろの点が襟先
    let acc = 0, tip = outer[outer.length - 1], keep = outer.length - 1;
    for (let i = outer.length - 1; i > 0; i--) {
      const segLen = Math.hypot(outer[i].x - outer[i - 1].x, outer[i].y - outer[i - 1].y);
      if (acc + segLen >= shift) {
        const t = (shift - acc) / segLen;
        tip = { x: outer[i].x + (outer[i - 1].x - outer[i].x) * t, y: outer[i].y + (outer[i - 1].y - outer[i].y) * t };
        keep = i - 1;
        break;
      }
      acc += segLen;
    }
    const foldFront = foldLine[foldLine.length - 1];
    outline = [...inner, foldFront, tip, ...outer.slice(0, keep + 1).reverse()];
    pointLen = Math.hypot(tip.x - foldFront.x, tip.y - foldFront.y);
    opening = 2 * Math.atan2(shift, leafW) * 180 / Math.PI; // 開き角度の目安（平面近似）
  }
  const mkCollar = (name, tf) => {
    const pts = outline.map(tf);
    const piece = {
      id: "collar", name, count: "1枚",
      pts, fill: "#ffffff",
      grainX: pts.reduce((s2, p) => s2 + p.x, 0) / pts.length,
      grainY0: Math.min(...pts.map((p) => p.y)) + 0.5, grainY1: Math.max(...pts.map((p) => p.y)) - 0.5,
      labelY: Math.max(...pts.map((p) => p.y)) - 0.4,
      seams: [
        seam("neck", inner.map(tf)),
        seam("back", [tf(outer[0]), tf(inner[0])]), // 背中心の端（身頃の開きと続く）
      ],
      notches: [tf(inner[notchIdx])], // 衿ぐり端（肩の位置）の目安
    };
    if (foldLine) { // レギュラーカラーの折り線（台衿と上衿の境目）を破線ガイドで
      const fl = foldLine.map(tf);
      piece.guides = fl.slice(1).map((p, i) => ({ x1: fl[i].x, y1: fl[i].y, x2: p.x, y2: p.y }));
    }
    return piece;
  };
  pieces.push(mkCollar("衿（右）", (p) => ({ x: p.x, y: p.y })));
  // 左半分は「後ろ中心と前中心を結ぶ線」で折り返した鏡像
  const P0 = inner[0], P1 = inner[inner.length - 1];
  const dx = P1.x - P0.x, dy = P1.y - P0.y, dd = dx * dx + dy * dy || 1;
  const reflect = (p) => {
    const t = ((p.x - P0.x) * dx + (p.y - P0.y) * dy) / dd;
    const qx = P0.x + dx * t, qy = P0.y + dy * t;
    return { x: 2 * qx - p.x, y: 2 * qy - p.y };
  };
  const left = mkCollar("衿（左）", reflect);
  left.pts.reverse(); // 鏡像で巻き方向が逆になるので戻す
  pieces.push(left);
  return { type: o.collar, width: cw, innerLen: totalLen, stand: standH, pointLen, opening, taper: isRound ? taperLen : null };
}

/* ---------- 着物（前で重ねて留める） ----------
   身頃は左右ごとに前後一体型で、肩は縫わずに折る（2026-12-09 ユーザー決定・
   本物の着物と同じ作り）。肩線がないので肩点の鋭角（衿が付けにくい原因）が
   消え、首元のはしの位置も自由に決められる。背中心は左右を縫い合わせる
   本物の縫い目。おくみは布一体のまま5mmつまんで縫い目らしくする。
   袖は袂袖（真ん中が輪の筒袖）、衿は帯状で半分・輪の型紙にする。 */
function buildKimono(ctx) {
  const { o, L, Ae, Wb, cx, Be, Ne, sa, kB, warnings } = ctx;
  const sd = clamp(o.sleeveDrop, 2.5, 20); // 袂の長さ（肩から袂の下まで）
  // 袖の横方向は「脇から袖口までの長さ」を直接指定できるようにする。
  // 未指定の場合だけ、従来どおり裄丈から身頃の半幅を差し引いて求める。
  const sw = Number.isFinite(o.kimonoSleeveLength)
    ? clamp(o.kimonoSleeveLength, 1, 30)
    : clamp(o.yuki, 6, 60) - Wb / 2;
  const yuki = Wb / 2 + sw; // 表示用: 首の後ろ中心から袖口までの裄丈
  /* ぬいの形で脇線の形を変える（2026-12-15 ユーザー提案）。
     座りぬい: 末広がりの裁断。身頃の脇線を裾に向けて外側へ広げる。
     正式な着物のまっすぐな筒型だと、座りぬいの丸いお腹・広い土台に
     布が取られて前の合わせが引っ張られ、衿元が開いてしまう
     （2026-12-09 ユーザー指摘）。裾側に広がりを持たせるとお腹に沿って
     合わせが閉じ、衿元が首に沿いやすくなる。
     立ちぬい: 筒型（広がりなし）。胴の太さが上下でほぼ変わらないので、
     ふつうのまっすぐな脇線でよい。 */
  const standing = o.kimonoShape === "standing";
  let flareK = standing ? 0 : clamp(L * 0.18, 0.3, 4); // 裾で片側が広がる量
  let AH = clamp(Ae * 0.55, 1.5, Math.max(sd - 0.3, 1.2)); // 袖付けの長さ（脇の上部・縦の距離）
  AH = Math.min(AH, L - 1.2, sd - 0.3); // 袖付けが袖の丈に収まるように
  /* 袖付けの線はわずかに斜めにする（肩の折り側が内側、端が外側）。
     袖の付け線も同じ形（浅いV字）に裁断して合わせるので、付けた袖が
     斜めのぶん傾くことはない（2026-12-09 ユーザー提案）。 */
  const bowK = clamp(AH * 0.11, 0.2, 0.8); // 袖付けの端が折り側より外に出る量
  const AHs = Math.hypot(AH, bowK); // 袖付けの線の半分の長さ（身頃・袖で一致させる）
  if (sw < 2) warnings.push("袖の長さが短く、袖口がほとんど取れません。袖の長さを長くしてください。");
  if (2 * sd < Ae) warnings.push("袂の筒（袖丈×2）が腕回りより細くなります。袖丈（袂）を長くすると腕が通ります。");
  const Wf = Wb * 0.80; // 前身頃の幅（打ち合わせの深さを含む。重なりを多めに取る）
  const diagY = clamp(L * 0.5, 1.5, L - 1); // 打ち合わせの線が前あきの端に届く高さ＝着丈の半分（2026-12-09 ユーザー希望で0.35から下げた）
  const okumiW = clamp(Be * 0.15, 2, Wf - 2); // おくみの幅
  const okumiX = Wf - okumiW; // おくみ線の位置（仕上がり）
  /* つまみ（疑似縫い目）: おくみは布一体のまま、5mmつまんで縫って
     本物らしい縫い目を作る。5mmのつまみは幅1cmを消費するので、
     型紙側に1cm分を足しておく（衿はつまんだ後の長さで作る）。 */
  const TUCK = 1.0, HALF_TUCK = TUCK / 2;
  // 裾と前あきの縦の縁は三つ折り始末にするため、縫い代を多めに取る
  const hemAllow = sa > 0 ? (Number.isFinite(o.kimonoHemAllowance) ? clamp(o.kimonoHemAllowance, 0, 3) : sa) : 0;
  /* 首元: 後ろ首ぐりの弧（全体）が首回り（ゆとり後）の半分になるよう
     弧の半幅 a を解く。肩で折るので位置の制約がなく、首に沿う長さにできる。 */
  const arcDepthK = clamp(Wb * 0.06, 0.5, 1.5); // 後ろ首ぐり弧の深さ
  const halfArcOf = (a) => cubicBez({ x: cx, y: arcDepthK }, { x: cx + kB * a, y: arcDepthK }, { x: cx + a - kB * a, y: arcDepthK * 0.95 }, { x: cx + a, y: 0 }, 16);
  const halfTargetK = Ne / 4; // 後ろ弧の半分の目標（全体で首回り（ゆとり後）の半分）
  const aMinK = Math.max(1.2, Wb / 2 - (okumiX - 0.5)); // 首元のはしがおくみ線より内側に来ない範囲
  const aMaxK = Math.max(aMinK, Wb / 2 - 0.8); // 肩の折りを最低0.8cm残す
  let aK;
  if (polyLen(halfArcOf(aMaxK)) <= halfTargetK) {
    aK = aMaxK;
    warnings.push("首回りが大きいため、後ろ首ぐりが首回りの半分より短くなります。");
  } else if (polyLen(halfArcOf(aMinK)) >= halfTargetK) {
    aK = aMinK;
    warnings.push("首回りが小さいため、後ろ首ぐりが首回りの半分より長くなります。");
  } else {
    let lo = aMinK, hi = aMaxK; // 弧の長さは半幅が大きいほど長くなる
    for (let i = 0; i < 50; i++) { const mid = (lo + hi) / 2; if (polyLen(halfArcOf(mid)) < halfTargetK) lo = mid; else hi = mid; }
    aK = (lo + hi) / 2;
  }
  const halfArc = halfArcOf(aK); // 後ろ首ぐりの弧の右半分（中心→首元のはし）
  const backArcLen = 2 * polyLen(halfArc); // 後ろ首ぐり全体の長さ（≒首回り（ゆとり後）の半分）
  const NPb = { x: cx + aK, y: 0 }; // 首元のはし（身頃座標）
  /* 肩の折りが長くならないよう、脇の角を内側に寄せる（2026-12-09
     ユーザー指摘「まだ肩がながすぎる」）。首ぐりの弧と打ち合わせの
     形はそのままに、寄せた分は袖付けより下の脇線の広がりで戻す。
     寄せた分（insetK）は半分を前身頃の幅の広がりで、半分を裾の角の
     内寄せで吸収する（身頃の裾の全幅は寄せる前と同じになる）。 */
  const foldTarget = clamp(L * 0.13, 0.5, 1.2); // 肩の折りの長さの目安（2026-12-09 ユーザー希望でさらに短く）
  const insetK = Math.max(0, Wb - NPb.x - foldTarget);
  /* 立ちぬいの筒型でも、脇線が裾に向けてすぼまらないように下限を付ける。
     脇の内寄せが小さい体型では、袖付けの端（bowKぶん外）より裾の角が
     内側に来てしまうため、その分だけ裾を広げて脇線を垂直に保つ。 */
  if (standing) flareK = Math.max(0, bowK - insetK / 2);
  const SCx = Wb - insetK; // 脇の角の位置（肩の折りの外側の端）
  const foldLen = SCx - NPb.x; // 肩の折りの長さ（首元のはし〜脇の角）
  /* 脇線の横位置（Wb からのずれ）: 袖付けの下端と裾の角の2点だけ決まる。
     袖付けの範囲は肩の折り側から端へわずかに斜め（bowKぶん外へ）で、
     その下は袖付けの下端から直線で斜めに張り出し、裾の角の手前だけ
     短く垂直に落とす（どちらも直線）。カーブで垂直に戻すと裾付近が
     すぼまって見えるため（2026-12-09 ユーザー指摘）。斜めのまま
     角に届くと、裾の太い縫い代（1.5cm）との交点で裁ち切り線が
     横に長く尖ってしまうため、最後だけ垂直にする。 */
  const sideOffAttach = -insetK + bowK; // 袖付けの下端
  const sideOffHem = flareK - insetK / 2; // 裾の角
  const sideCurvePts = (sign) => { // 袖付けの下端→裾の角の脇線（前・後共通）
    const tick = clamp((L - AH) * 0.35, 0.3, 0.6); // 裾の角の手前の垂直な区間
    return [
      { x: Wb + sideOffAttach, y: sign * AH },
      { x: Wb + sideOffHem, y: sign * (L - tick) },
      { x: Wb + sideOffHem, y: sign * L },
    ];
  };
  /* 前の斜め線（仕上がり・前身頃ローカル座標）: 肩点で衿の付け線が
     折り返すような鋭角にならないよう、後ろ弧の接線の傾き（θ）と
     合わせて約100°開く急な角度（β）で出発し、DP へ直線方向に
     収まるベジェ曲線にする（肩点の角が取れて衿が沿う）。 */
  const NP = { x: foldLen, y: 0 }, DP = { x: Wf, y: diagY };
  const thetaK = Math.atan2(0.95 * arcDepthK, kB * aK); // 後ろ弧の終わりの接線の角度
  const betaK = clamp(1.75 - thetaK, 0.6, 1.43); // 斜め線の出発角度（θ＋β ≒ 100°）
  const chordK = Math.hypot(DP.x - NP.x, DP.y - NP.y);
  const diagCurve = cubicBez(NP,
    { x: NP.x + Math.cos(betaK) * chordK * 0.35, y: NP.y + Math.sin(betaK) * chordK * 0.35 },
    { x: DP.x - ((DP.x - NP.x) / chordK) * chordK * 0.30, y: DP.y - ((DP.y - NP.y) / chordK) * chordK * 0.30 },
    DP, 24);
  const diagLen = polyLen(diagCurve); // 仕上がりの斜め線の長さ
  /* おくみのつまみ: 斜め線は「つまんだ後に設計どおりの曲線」になるよう、
     つまみの帯の部分だけ水平な段を入れて描く。つまむと段が折り込まれて
     消え、仕上がりの曲線に段差が出ない。ガイド3本の上端も段の高さでそろう。 */
  let yA = diagY;
  for (let i = 1; i < diagCurve.length; i++) {
    const p0 = diagCurve[i - 1], p1 = diagCurve[i];
    if (p0.x <= okumiX && p1.x >= okumiX) { yA = p0.y + (p1.y - p0.y) * ((okumiX - p0.x) / Math.max(p1.x - p0.x, 1e-9)); break; }
  }
  const diagFlat = [];
  for (const p of diagCurve) { if (p.x < okumiX - 1e-9) diagFlat.push(p); else break; }
  diagFlat.push({ x: okumiX, y: yA }, { x: okumiX + TUCK, y: yA });
  for (const p of diagCurve) { if (p.x > okumiX + 1e-9) diagFlat.push({ x: p.x + TUCK, y: p.y }); }
  // 合わせを留める位置の目安: 仕上がりの斜め線の55%地点（つまみの帯より外側なら型紙では+つまみ分）
  const tapePt = (() => {
    let acc = 0;
    for (let i = 1; i < diagCurve.length; i++) {
      const segLen = Math.hypot(diagCurve[i].x - diagCurve[i - 1].x, diagCurve[i].y - diagCurve[i - 1].y);
      if (acc + segLen >= diagLen * 0.55) {
        const t = (diagLen * 0.55 - acc) / segLen, p0 = diagCurve[i - 1], p1 = diagCurve[i];
        const pt = { x: p0.x + (p1.x - p0.x) * t, y: p0.y + (p1.y - p0.y) * t };
        return pt.x > okumiX ? { x: pt.x + TUCK, y: pt.y } : pt;
      }
      acc += segLen;
    }
    return { ...DP };
  })();
  const CORNERf = { x: Wf + TUCK, y: L }; // 前身頃の裾の内側の角（つまみ分を足した後）
  /* 身頃: 後ろ半分（下）＋前身頃（上）を肩の折りで繋いだ1枚。
     前身頃ローカル座標 (fx, fy) は身頃座標 (SCx − fx, −fy) に置く。 */
  const Mf = (p) => ({ x: SCx - p.x, y: -p.y });
  const neckRaw = [...halfArc, ...diagFlat.slice(1).map(Mf)];
  /* 肩点 NP の角は小さな丸みでつなぐ。角をそのまま残すと、縫い代の
     裁ち切り線が角の内側で折れ返ってしまうため。衿は丸めた後の
     実測の長さで作る。 */
  const iNP = halfArc.length - 1;
  /* 肩点の前後1.3cmの地点を補間で取り、そこを2次ベジェでつなぐ
     （サンプル数で決めると、小さいサイズで丸みが急になりすぎるため） */
  const walkPt = (idx, dir, dist) => {
    let acc = 0, i = idx;
    while (i + dir >= 0 && i + dir < neckRaw.length) {
      const j = i + dir;
      const segLen = Math.hypot(neckRaw[j].x - neckRaw[i].x, neckRaw[j].y - neckRaw[i].y);
      if (acc + segLen >= dist) { const t = (dist - acc) / segLen; return { pt: { x: neckRaw[i].x + (neckRaw[j].x - neckRaw[i].x) * t, y: neckRaw[i].y + (neckRaw[j].y - neckRaw[i].y) * t }, keep: dir > 0 ? j : i, len: dist }; }
      acc += segLen; i = j;
    }
    return { pt: neckRaw[i], keep: i, len: acc };
  };
  const wA = walkPt(iNP, -1, 1.3), wB = walkPt(iNP, 1, 1.3);
  const blendA = wA.pt, blendB = wB.pt, blendC = neckRaw[iNP];
  const blend = [];
  for (let i = 1; i < 7; i++) {
    const t = i / 7, u = 1 - t;
    blend.push({ x: u * u * blendA.x + 2 * u * t * blendC.x + t * t * blendB.x, y: u * u * blendA.y + 2 * u * t * blendC.y + t * t * blendB.y });
  }
  // 補間点のすぐ近くの元のサンプルは落とす（点が近すぎると裁ち切り線が潰れるため）
  let keepA = wA.keep, keepB = wB.keep;
  while (keepA > 0 && Math.hypot(neckRaw[keepA - 1].x - blendA.x, neckRaw[keepA - 1].y - blendA.y) < 0.15) keepA--;
  while (keepB < neckRaw.length - 1 && Math.hypot(neckRaw[keepB].x - blendB.x, neckRaw[keepB].y - blendB.y) < 0.15) keepB++;
  const neckPath = [...neckRaw.slice(0, keepA), blendA, ...blend, blendB, ...neckRaw.slice(keepB)];
  const seg = []; // {p, a}: a はその点から次の点への辺の縫い代
  neckPath.forEach((p, i) => seg.push({ p, a: i === neckPath.length - 1 ? hemAllow : sa })); // 最後の点の先は前あきの縦の縁
  seg.push({ p: Mf(CORNERf), a: hemAllow }); // 前の裾
  for (const p of sideCurvePts(-1).reverse()) seg.push({ p, a: sa }); // 前の脇線（裾の角→袖付けの下端）
  seg.push({ p: { x: SCx, y: 0 }, a: sa }); // 脇の角 → 後ろの脇線
  sideCurvePts(1).forEach((p, i, arr) => seg.push({ p, a: i === arr.length - 1 ? hemAllow : sa })); // 後ろの脇線（袖付けの下端→裾の角、最後の点の先は裾）
  seg.push({ p: { x: cx, y: L }, a: sa }); // 背中心の縫い目
  const bodyPts = seg.map((s) => s.p);
  const bodyAllow = seg.map((s) => s.a);
  const bodySeams = [
    seam("neck", neckPath),
    seam("attach", [{ x: Wb + sideOffAttach, y: -AH }, { x: SCx, y: 0 }, { x: Wb + sideOffAttach, y: AH }]),
    seam("side", sideCurvePts(-1)),
    seam("side", sideCurvePts(1)),
    seam("back", [{ x: cx, y: arcDepthK }, { x: cx, y: L }]),
  ];
  const bodyGuides = [
    { x1: NPb.x, y1: 0, x2: SCx, y2: 0 }, // 肩の折り線
    ...[0, HALF_TUCK, TUCK].map((d) => { const gx = SCx - (okumiX + d); return { x1: gx, y1: -yA, x2: gx, y2: -L }; }), // おくみのつまみ位置（真ん中が山）
  ];
  const bodyNotches = [Mf(tapePt), { x: Wb + sideOffAttach, y: -AH }, { x: Wb + sideOffAttach, y: AH }];
  const bodyGrain = { grainX: SCx - 0.8, grainY0: -L * 0.55, grainY1: L * 0.55, labelY: L - 0.8 };
  const pieces = [];
  pieces.push({
    id: "kbody", name: "身頃（右・着物）", count: "1枚",
    pts: bodyPts, edgeAllow: bodyAllow, fill: "#ffffff", ...bodyGrain,
    seams: bodySeams, guides: bodyGuides, notches: bodyNotches,
  });
  const mirrorX = (pts, w) => pts.map((p) => ({ x: w - p.x, y: p.y }));
  // 左は鏡像＋点の並び反転に合わせて、辺ごとの縫い代も並べ替える
  const bodyAllowL = bodyAllow.map((_, j) => j < bodyAllow.length - 1 ? bodyAllow[bodyAllow.length - 2 - j] : bodyAllow[bodyAllow.length - 1]);
  pieces.push({
    id: "kbody", name: "身頃（左・着物）", count: "1枚",
    pts: mirrorX(bodyPts, Wb).reverse(), edgeAllow: bodyAllowL, fill: "#ffffff",
    grainX: Wb - bodyGrain.grainX, grainY0: bodyGrain.grainY0, grainY1: bodyGrain.grainY1, labelY: bodyGrain.labelY,
    seams: bodySeams.map((s) => ({ ...s, pts: mirrorX(s.pts, Wb) })),
    guides: bodyGuides.map((g) => ({ x1: Wb - g.x1, y1: g.y1, x2: Wb - g.x2, y2: g.y2 })),
    notches: mirrorX(bodyNotches, Wb),
  });
  // 袂袖: 横が袖幅、縦が袂2つ分の長さで、上端ではなく真ん中が輪（折り）
  const rr = Math.min(sd * 0.5, sw * 0.4); // 袂の丸み
  const arcPts = (ccx, ccy, r, a0, a1, n) => {
    const out = [];
    for (let i = 0; i <= n; i++) { const a = a0 + ((a1 - a0) * i) / n; out.push({ x: ccx + r * Math.cos(a), y: ccy + r * Math.sin(a) }); }
    return out;
  };
  pieces.push({
    id: "ksleeve", name: "袖（着物・袂）", count: "2枚（同じ形）",
    pts: [
      { x: bowK, y: 0 }, { x: sw - rr, y: 0 },
      ...arcPts(sw - rr, rr, rr, -Math.PI / 2, 0, 6).slice(1),
      { x: sw, y: 2 * sd - rr },
      ...arcPts(sw - rr, 2 * sd - rr, rr, 0, Math.PI / 2, 6).slice(1),
      { x: bowK, y: 2 * sd },
      { x: bowK, y: sd + AH }, { x: 0, y: sd }, { x: bowK, y: sd - AH }, // 付け線は身頃に合わせた浅いV字（内側の縁は端の位置にそろえる）
    ],
    fill: "#ffffff",
    grainX: sw / 2, grainY0: sd * 0.7, grainY1: sd * 1.3, labelY: 2 * sd - 0.8,
    seams: [seam("attach", [{ x: bowK, y: sd - AH }, { x: 0, y: sd }, { x: bowK, y: sd + AH }])],
    fold: { from: { x: 0, y: sd }, to: { x: sw, y: sd } }, // 袖の上端になる折り
    notches: [{ x: 0, y: sd }, { x: sw, y: sd }],
  });
  // 衿: 斜めの付け線×2＋後ろの首ぐり弧の長さの帯。真ん中が輪（折り）。
  // 長さは「つまんだ後」の寸法で作る。肩点の丸みで短くなる分は、
  // 弧と斜め線から角の部分を差し引いて丸みの長さを足し直す。
  // 端を折り返して入れ込むため、両端に1cmずつ余裕を足す。
  const collarEndExtra = 1.0; // 衿の端の余裕（片側）
  const neckSideLen = polyLen(halfArc) + diagLen
    - wA.len - wB.len
    + polyLen([blendA, ...blend, blendB]); // 肩点を丸めた後の片側の付け線の長さ
  const Lc = 2 * neckSideLen + 2 * collarEndExtra;
  const cwK = Number.isFinite(o.kimonoCollarWidth) ? clamp(o.kimonoCollarWidth, 0.5, 3.5) : clamp(o.collarWidth, 0.5, 3.5); // 衿の太さ（仕上がり幅）
  // 衿の帯は左右対称なので、型紙は半分だけにして真ん中（後ろ中心）を
  // 輪（折り）にする。長い帯のまま出すと印刷が3枚に分かれるため
  // （2026-12-09 ユーザー希望）。輪の辺に縫い代は付けない。
  const Lh = Lc / 2; // 半分の長さ（後ろ中心〜端）
  const collarEdgeAllow = [sa, sa, sa, 0]; // 最後の辺が輪
  pieces.push({
    id: "kcollar", name: "衿（着物）", count: "半分・輪で1枚",
    pts: [{ x: 0, y: 0 }, { x: Lh, y: 0 }, { x: Lh, y: 2 * cwK }, { x: 0, y: 2 * cwK }],
    edgeAllow: collarEdgeAllow,
    fill: "#ffffff",
    grainX: Lh / 2, grainY0: cwK - 0.5, grainY1: cwK + 0.5, labelY: 2 * cwK - 0.5,
    seams: [
      seam("neck", [{ x: 0, y: 0 }, { x: Lh, y: 0 }]),
      seam("neck", [{ x: Lh, y: 2 * cwK }, { x: 0, y: 2 * cwK }]),
    ],
    guides: [{ x1: 0, y1: cwK, x2: Lh, y2: cwK }], // 太さ方向の折り線
    fold: { from: { x: 0, y: 0 }, to: { x: 0, y: 2 * cwK } }, // 後ろ中心が輪
  });
  const kimonoInfo = { yuki, sleeveLength: sw, sleeveDrop: sd, attach: AHs, collarLen: Lc, collarWidth: cwK, tuck: TUCK, okumiWidth: okumiW, collarEndExtra, hemAllowance: hemAllow, shoulder: foldLen, neckArc: backArcLen, diagLen, flare: flareK, inset: insetK, bow: bowK, shape: standing ? "standing" : "sitting" };
  return { pieces, kimonoInfo };
}

/* ---------- 型紙計算の入口 ----------
   共通の寸法（ゆとり後の胴・首・腕、首ぐりの弧、ラグランの寸法）を
   先に決め、種類ごとのビルダーに渡す。着物でも首ぐり・ラグランの
   寸法自体は仕様表示用に計算するが、関係する警告は出さない。 */
function computePattern(input = {}) {
  const o = { ...DEFAULTS, ...input };
  const B = clamp(o.chest, 10, 120);
  const L = clamp(o.length, 4, 60);
  const N = clamp(o.neck, 6, 80);
  const A = clamp(o.arm, 4, 50);
  const SL = clamp(o.sleeveLength, 1, 40);
  const ease = clamp(o.easePct, 0, 30);
  const armEase = clamp(o.armEasePct, 0, 40);
  const sa = o.seamOn ? clamp(o.seamAllowance, 0.3, 2) : 0;
  const f = 1 + ease / 100;
  const Be = B * f, Ne = N * f, Ae = A * (1 + armEase / 100); // 腕回りだけ別のゆとり
  const warnings = [];
  const isKimono = o.garment === "kimono";

  const Wb = Be / 2; // 身頃幅（前・後とも同じ）
  const cx = Wb / 2;
  const Ws = Ae;     // 袖幅（付け根＝出来上がり腕回り）

  /* 首ぐり: 衿ぐり1周は「前の弧 ＋ 後ろの弧 ＋ 袖の上辺×2」で
     首回り（ゆとり後 Ne）と一致させる。前と後ろは深さ・丸みを別々に
     調整できるが、幅（neckA）は前後共通（ラグラン線の始点をそろえ、
     袖を左右対称のままにするため）。前弧＋後弧の合計が目標になるよう
     neckA を解く（袖の上辺の分を差し引かないと衿が開きすぎる）。
     深さ・丸みの効き方: 共通の調整値 ＋ 前だけ／後ろだけの調整値。 */
  const adjC = clamp(o.neckDepthAdj, -1.5, 1.5);
  const adjF = clamp(adjC + clamp(o.neckDepthAdjF, -1.5, 1.5), -2, 2); // 前の深さ調整（共通＋前だけ）
  const adjB = clamp(adjC + clamp(o.neckDepthAdjB, -1.5, 1.5), -2, 2); // 後ろの深さ調整（共通＋後ろだけ）
  const kF = clamp(o.neckRoundness + clamp(o.neckRoundnessF, -0.3, 0.3), 0.1, 0.7); // 前の丸み
  const kB = clamp(o.neckRoundness + clamp(o.neckRoundnessB, -0.3, 0.3), 0.1, 0.7); // 後ろの丸み（着物の後ろ首ぐり弧にも効く）
  const neckDepthOf = (a, adj) => Math.max(0.35, a * o.neckDepthRatio * 2 + adj); // 深さ = 幅(2a) × 比率 ＋ 調整
  /* 首ぐりの曲線は左右2本の3次ベジェ。
     半楕円だと端の接線が真下を向き、なだらかなラグラン線と鋭角にぶつかって
     衿の両端が尖る（縫い代の裁ち切り線はさらに尖って見える）。
     制御点を内側に置いて端の接線を斜め（約47°）にし、角を柔らかくする（2026-12-08 修正）。
     接線を斜めにすると弧は半楕円より少し短くなるため、同じ衿ぐり1周でも
     首幅は半楕円版より約0.25cm広くなる（深さはほぼ同じ）。 */
  const neckCurveOf = (a, adj, k) => {
    const d = neckDepthOf(a, adj); // k = 制御点の内側への寄せ具合（端の接線の角度を決める）
    const left = cubicBez({ x: cx - a, y: 0 }, { x: cx - a + k * a, y: d * 0.95 }, { x: cx - k * a, y: d }, { x: cx, y: d }, 16);
    const right = cubicBez({ x: cx, y: d }, { x: cx + k * a, y: d }, { x: cx + a - k * a, y: d * 0.95 }, { x: cx + a, y: 0 }, 16);
    return left.concat(right.slice(1));
  };
  const neckTotalTarget = Ne - 2 * o.sleeveTopWidth; // 前弧＋後弧の目標
  let neckA = Ne / 4;
  {
    let lo = 0.5, hi = Ne;
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      const sum = polyLen(neckCurveOf(mid, adjF, kF)) + polyLen(neckCurveOf(mid, adjB, kB));
      if (sum < neckTotalTarget) lo = mid; else hi = mid;
    }
    neckA = (lo + hi) / 2;
  }
  const maxA = Wb / 2 - 1.2; // ラグラン線の横の余地を最低1.2cm残す範囲
  let neckClamped = false;
  if (neckA > maxA) { neckA = Math.max(maxA, 1.2); neckClamped = true; }
  const neckW = neckA * 2;
  const neckDF = neckDepthOf(neckA, adjF), neckDB = neckDepthOf(neckA, adjB);
  const neckD = neckDF; // 代表値（前）。後ろは neckDB
  if (neckClamped && !isKimono) warnings.push("首回りが大きいため、ラグラン線の余地を確保できるよう首ぐりを少し狭く調整しました。");
  const neckArcF = neckCurveOf(neckA, adjF, kF); // 前の首ぐり（左→右）
  const neckArcB = neckCurveOf(neckA, adjB, kB); // 後ろの首ぐり（左→右）
  const neckArcLen = (polyLen(neckArcF) + polyLen(neckArcB)) / 2; // 前後の平均（衿ぐり1周の計算用）

  /* ラグラン線:
     身頃側は「首ぐりの端 (cx±neckA, 0) → 脇 (Wb, D)」の直線。
     横の距離 runB と縦 D から長さ Lr が決まる。
     袖側は横の距離 runS が違う（袖幅から決まる）ので、長さが Lr と
     一致するよう縦の落ち dropS を解く。 */
  const runB = Wb / 2 - neckA;
  const topHalf = o.sleeveTopWidth / 2;
  const runS = Ws / 2 - topHalf;
  // 袖側で解けるための最小の深さ（ラグラン線が袖の横幅より長くないと解けない）
  const minD = Math.sqrt(Math.max(0, Math.pow(runS + 0.6, 2) - runB * runB));
  let D = Ae * o.raglanDepthRatio;
  if (D < minD) D = minD;
  if (D > L - 1.0) D = Math.max(L - 1.0, minD); // 脇線を最低1cm残したいが、解けない場合は長さ優先
  const Lr = Math.hypot(runB, D);
  const dropS = Math.sqrt(Math.max(Lr * Lr - runS * runS, 0.04));
  const sideLen = L - D; // 脇線の長さ（脇→裾、縦まっすぐ）
  if (sideLen < 1.2 && !isKimono) warnings.push(`着丈に対して脇が深く、脇の縫い線がほとんど残りません（縦 ${Math.max(sideLen, 0).toFixed(1)}cm）。着丈を長くするか、腕回りを小さくすると縫いやすくなります。`);
  // 袖口の絞りは、腕の実寸×1.02 を下回らない範囲で付ける（ゆとりが小さいときは絞らない）
  const taperX = Math.min(Ws * 0.03, Math.max(0, (Ae - A * 1.02) / 2));
  const cuffY = dropS + SL;
  const cuffWidth = Ws - taperX * 2;
  if (cuffWidth < A && !isKimono) warnings.push("袖口が腕の太さより細くなります。ゆとりを増やすと通りやすくなります。");

  const ragR = linePts({ x: cx + neckA, y: 0 }, { x: Wb, y: D }, 6);
  const ragL = linePts({ x: 0, y: D }, { x: cx - neckA, y: 0 }, 6);
  const sRagR = linePts({ x: Ws / 2 + topHalf, y: 0 }, { x: Ws, y: dropS }, 6);
  const sRagL = linePts({ x: 0, y: dropS }, { x: Ws / 2 - topHalf, y: 0 }, 6);
  const raglanBodyLen = polyLen(ragR);
  const raglanSleeveLen = polyLen(sRagR);
  const ov = Math.min(o.velcroOverlap / 2, neckA - 0.3); // 後身頃の片側の重なり代

  const ctx = {
    o, L, Ae, Wb, cx, Be, Ne, sa, kB, warnings,
    neckA, neckArcF, neckArcB, neckDB, D, Ws, dropS, cuffY, taperX, ov,
    ragR, ragL, sRagR, sRagL, topHalf,
  };
  let pieces, kimonoInfo = null, skirtInfo = null, collarInfo = null;
  if (isKimono) {
    ({ pieces, kimonoInfo } = buildKimono(ctx));
  } else {
    pieces = buildRaglanPieces(ctx);
    if (o.garment === "gather" || o.garment === "circle") skirtInfo = addSkirt(ctx, pieces);
    if (o.collar === "round" || o.collar === "regular") collarInfo = addCollar(ctx, pieces);
  }

  for (const p of pieces) {
    p.cutPts = sa > 0 ? (p.edgeAllow ? offsetPolygonVar(p.pts, p.edgeAllow) : offsetPolygon(p.pts, sa)) : null;
    // 輪（折り）の辺は縫い代を付けない: 折り線上の裁ち切り点を正しい位置に戻す
    if (p.cutPts && p.foldFix) for (const f of p.foldFix) p.cutPts[f.i] = f.pt;
    if (p.cutPts) p.cutPts = removeLoops(p.cutPts);
    // 縫い代を多めに取った辺には、通常の縫い代（二つ折り用）の裁ち切り線も併記する
    if (p.cutPts && p.edgeAllow) {
      const uni = offsetPolygon(p.pts, sa);
      const alt = [];
      for (let i = 0; i < p.pts.length; i++) {
        if (Math.abs(p.edgeAllow[i] - sa) > 1e-9) {
          const A = uni[i], Bq = uni[(i + 1) % p.pts.length];
          alt.push({ x1: A.x, y1: A.y, x2: Bq.x, y2: Bq.y });
        }
      }
      if (alt.length) p.altLines = alt;
    }
    const bbPts = [...(p.cutPts || p.pts)];
    if (p.altLines) for (const g of p.altLines) bbPts.push({ x: g.x1, y: g.y1 }, { x: g.x2, y: g.y2 });
    p.bb = bbox(bbPts);
    p.bbF = bbox(p.pts);
  }

  return {
    inputs: { B, L, N, A, SL, ease, sa },
    Be, Ne, Ae, Wb, Ws,
    neckW, neckD, neckDF, neckDB,
    raglan: { depth: D, len: Lr, bodyLen: raglanBodyLen, sleeveLen: raglanSleeveLen, drop: dropS },
    velcro: { band: ov * 2, each: ov }, // 後身頃の重なり帯の幅と、片側の重なり代
    sleeve: { drop: dropS, topWidth: o.sleeveTopWidth, cuffWidth, totalLen: cuffY },
    lengths: {
      raglanBody: raglanBodyLen,
      raglanSleeve: raglanSleeveLen,
      raglanDiff: Math.abs(raglanBodyLen - raglanSleeveLen),
      neckArc: neckArcLen,
      neckTotal: neckArcLen * 2 + o.sleeveTopWidth * 2, // 衿ぐり1周 = 身頃弧×2 + 袖の上辺×2
      neckDiff: Math.abs(neckArcLen * 2 + o.sleeveTopWidth * 2 - Ne),
      side: sideLen,
    },
    pieces, warnings,
    garment: o.garment, skirt: skirtInfo, // ワンピース情報（tshirt のとき skirt は null）
    collar: collarInfo, // 衿情報（衿なしのとき null）
    kimono: kimonoInfo, // 着物情報（着物のときだけ）
    seamTypes: SEAM_TYPES, // 凡例用（種別 → ラベルと色）
  };
}

/* ブラウザ（global）と Node（module）の両方で使えるようにする */
if (typeof module !== "undefined" && module.exports) {
  module.exports = { computePattern, polyLen, offsetPolygon, offsetPolygonVar, linePts, DEFAULTS };
}
if (typeof window !== "undefined") {
  window.NuiPattern = { computePattern, polyLen, offsetPolygon, linePts, DEFAULTS };
}
