/**
 * ぬいぐるみ用Tシャツ型紙 — 型紙計算コア
 *
 * 仕様（2026-12-08 改訂: ラグランベース）:
 * - 対象のぬいは肩がなく頭と胴が丸くつながり、腕が真横に出ている体型。
 *   肩の縫い目を取る場所がないため、セットイン（別袖＋袖ぐり）はやめて
 *   ラグランをベースにする（docs/shape.md 参照）。
 * - 身頃は前・後で同形が基本（ぬいは前後で体型が変わることが少ないため）。
 *   首ぐりも前後共通。ダーツなし。
 * - 前身頃は1枚。後身頃は背中の真ん中で左右2つに分け、それぞれ中心を
 *   越える重なり代を持たせ、重ねてマジックテープで留める
 *   （ぬい服の一般的な着せ方。2026-12-08 追加）。
 * - 身頃の輪郭: 首ぐりの端から脇まで斜めに「ラグラン線」を引き、
 *   脇から裾までは縦まっすぐ。肩線・袖ぐりはない。
 * - 袖は左右対称の1パーツ。上辺（首側の短い辺）から脇までラグラン線が下り、
 *   脇の下から袖口までが袖丈。2枚とも同じ向きでよい（反転不要）。
 * - 縫い合わせる辺の長さは必ず一致させる:
 *   身頃のラグラン線と袖のラグラン線は、同じ長さ Lr になるよう
 *   袖側の落ち寸法（drop）を数値計算で決める。
 *   衿ぐり1周（身頃の首ぐり弧×2＋袖の上辺×2）は首回り（ゆとり後）と
 *   一致するよう首幅を解く。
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

/** a→b の直線を n 分割した点列（両端を含む） */
function linePts(a, b, n = 6) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    pts.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  }
  return pts;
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

/* ---------- 型紙計算 ---------- */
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
  kimonoHemAllowance: null, // 裾・前あきの縫い代 cm（着物用: 三つ折りする縁だけ。未指定時は通常の縫い代）
  sleeveDrop: 5,          // 袖丈（袂の長さ）cm（着物用: 肩から袂の下まで）
  skirtLength: 6,         // スカート丈 cm（ウエストから裾まで）
  gatherRatio: 1.5,       // ギャザー倍率（スカートの布幅 = ウエスト周り × この倍率）
  circleAngle: 360,       // サーキュラースカートの広がり角度（度）: 360=全円 270=3/4円 180=半円 90=1/4円
  collar: "none",         // 衿: "none" | "round"（丸衿）| "regular"（レギュラーカラー）
  collarWidth: 1.8,       // 衿の幅 cm（丸衿=衿幅、レギュラー=台衿＋上衿の合計）
};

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
  const kB = clamp(o.neckRoundness + clamp(o.neckRoundnessB, -0.3, 0.3), 0.1, 0.7); // 後ろの丸み
  const neckDepthOf = (a, adj) => Math.max(0.35, a * o.neckDepthRatio * 2 + adj); // 深さ = 幅(2a) × 比率 ＋ 調整
  /* 首ぐりの曲線は左右2本の3次ベジェ。
     半楕円だと端の接線が真下を向き、なだらかなラグラン線と鋭角にぶつかって
     衿の両端が尖る（縫い代の裁ち切り線はさらに尖って見える）。
     制御点を内側に置いて端の接線を斜め（約47°）にし、角を柔らかくする（2026-12-08 修正）。
     接線を斜めにすると弧は半楕円より少し短くなるため、同じ衿ぐり1周でも
     首幅は半楕円版より約0.25cm広くなる（深さはほぼ同じ）。 */
  const cubicBez = (p0, c1, c2, p1, n) => {
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n, u = 1 - t;
      pts.push({
        x: u * u * u * p0.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * p1.x,
        y: u * u * u * p0.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * p1.y,
      });
    }
    return pts;
  };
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
  if (neckClamped) warnings.push("首回りが大きいため、ラグラン線の余地を確保できるよう首ぐりを少し狭く調整しました。");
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
  if (sideLen < 1.2) warnings.push(`着丈に対して脇が深く、脇の縫い線がほとんど残りません（縦 ${Math.max(sideLen, 0).toFixed(1)}cm）。着丈を長くするか、腕回りを小さくすると縫いやすくなります。`);

  /* --- 身頃（前後同形・1パーツ） ---
     輪郭: 首ぐり右端 →（ラグラン線）→ 右脇 → 裾 → 左脇 →（ラグラン線）
           → 首ぐり左端 → 首ぐり弧 → 閉じる */
  const ragR = linePts({ x: cx + neckA, y: 0 }, { x: Wb, y: D }, 6);
  const ragL = linePts({ x: 0, y: D }, { x: cx - neckA, y: 0 }, 6);
  const bodyPts = [];
  bodyPts.push({ x: cx + neckA, y: 0 });                 // 首ぐり右端
  for (let i = 1; i < ragR.length; i++) bodyPts.push(ragR[i]); // 右ラグラン線 → 右脇 (Wb, D)
  bodyPts.push({ x: Wb, y: L });                          // 右脇 → 裾
  bodyPts.push({ x: 0, y: L });                           // 裾
  for (let i = 0; i < ragL.length; i++) bodyPts.push(ragL[i]); // 左脇 (0, D) → 左ラグラン線 → 首ぐり左端
  for (let i = 1; i < neckArcF.length - 1; i++) bodyPts.push(neckArcF[i]); // 前の首ぐり弧（両端は既にある点と重なるので除く）

  const raglanBodyLen = polyLen(ragR);

  /* --- 後身頃（背中の真ん中で左右に分割・マジックテープ用） ---
     後身頃は bodyPts と同じ輪郭を、中心（x=cx）で左右に分ける。
     各半分は中心を ov だけ越える重なり代を持ち、閉じたとき左右が
     幅 velcroOverlap の帯で重なる。その帯にマジックテープを付ける。
     右半分は左半分の鏡像なので、型紙としては左右対称。 */
  const ov = Math.min(o.velcroOverlap / 2, neckA - 0.3); // 片側の重なり代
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

  /* --- 袖（ラグラン・左右対称の1パーツ） ---
     輪郭: 上辺左端 → 上辺右端 →（ラグラン線）→ 右脇 → 袖口右 → 袖口左
           → 左脇 →（ラグラン線）→ 上辺左端
     袖丈 SL は脇の下から袖口までの長さ。袖口は付け根より少し細くするが、
     腕（実寸 A）が通る幅は確保する。 */
  // 袖口の絞りは、腕の実寸×1.02 を下回らない範囲で付ける（ゆとりが小さいときは絞らない）
  const taperX = Math.min(Ws * 0.03, Math.max(0, (Ae - A * 1.02) / 2));
  const cuffY = dropS + SL;
  const cuffWidth = Ws - taperX * 2;
  if (cuffWidth < A) warnings.push("袖口が腕の太さより細くなります。ゆとりを増やすと通りやすくなります。");
  const T1 = { x: Ws / 2 - topHalf, y: 0 }, T2 = { x: Ws / 2 + topHalf, y: 0 };
  const U1 = { x: 0, y: dropS }, U2 = { x: Ws, y: dropS };
  const sRagR = linePts(T2, U2, 6);
  const sRagL = linePts(U1, T1, 6);
  const sleevePts = [];
  sleevePts.push(T1, T2);
  for (let i = 1; i < sRagR.length; i++) sleevePts.push(sRagR[i]); // 右ラグラン線 → 右脇
  sleevePts.push({ x: Ws - taperX, y: cuffY });                    // 右袖口
  sleevePts.push({ x: taperX, y: cuffY });                         // 左袖口
  sleevePts.push(U1);                                              // 左脇
  for (let i = 1; i < sRagL.length - 1; i++) sleevePts.push(sRagL[i]); // 左ラグラン線（両端は既にある点と重なるので除く）

  const raglanSleeveLen = polyLen(sRagR);

  /* 縫い合わせの対応を色で示すための縫い目種別。
     パーツ自体は白地にし、縫い合わせる線同士を同じ色で描く（2026-12-08 追加）。 */
  const SEAM_TYPES = {
    raglan: { label: "ラグラン線（身頃 ⇔ 袖）", color: "#2563eb" },
    side: { label: "脇線（前身頃 ⇔ 後身頃）", color: "#16a34a" },
    under: { label: "袖下線（袖どうし）", color: "#ea580c" },
    neck: { label: "首ぐり（前・後・袖がつながる）", color: "#9333ea" },
    back: { label: "背中の合わせ（マジックテープ）", color: "#db2777" },
    waist: { label: "ウエスト（身頃 ⇔ スカート）", color: "#ca8a04" },
    shoulder: { label: "肩線（前身頃 ⇔ 後身頃）", color: "#4d7c0f" },
    attach: { label: "袖付け（身頃 ⇔ 袖）", color: "#0e7490" },
  };
  const seam = (type, pts) => ({ type, color: SEAM_TYPES[type].color, pts });
  const backLeftNeck = backLeftPts.slice(3 + ragL.length).concat([backLeftPts[0]]); // 後身頃（左）の首ぐり部分
  const backLeftSeams = [
    seam("raglan", ragL),
    seam("side", [{ x: 0, y: D }, { x: 0, y: L }]),
    seam("neck", backLeftNeck),
    seam("back", [backLeftPts[0], backLeftPts[1]]), // 中心側の辺（テープで合わせる）
  ];
  const mirrorSeams = (seams) => seams.map((s) => ({ ...s, pts: s.pts.map((p) => ({ x: Wb - p.x, y: p.y })) }));

  const bodyGrain = { grainY0: D + 0.5, grainY1: Math.min(Math.max(D + 0.9, L - 2.0), L - 1.15), labelY: L - 0.8 };
  const pieces = o.garment === "kimono" ? [] : [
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
  /* --- 着物（前で重ねて留める） ---
     後身頃1枚（背中は開かない）＋前身頃2枚（斜めの打ち合わせ線）＋
     袂袖（上端が輪の筒袖）＋帯状の衿。肩線は前後を縫い合わせ、
     袖は身頃の脇の上部（袖付け）に付ける。おくみは付けない簡略版。 */
  let kimonoInfo = null;
  if (o.garment === "kimono") {
    const sd = clamp(o.sleeveDrop, 2.5, 20); // 袂の長さ（肩から袂の下まで）
    // 袖の横方向は「脇から袖口までの長さ」を直接指定できるようにする。
    // 未指定の場合だけ、従来どおり裄丈から身頃の半幅を差し引いて求める。
    const sw = Number.isFinite(o.kimonoSleeveLength)
      ? clamp(o.kimonoSleeveLength, 1, 30)
      : clamp(o.yuki, 6, 60) - Wb / 2;
    const yuki = Wb / 2 + sw; // 表示用: 首の後ろ中心から袖口までの裄丈
    /* 末広がりの裁断（ぬい用）: 身頃の脇線を、裾に向けて外側へ広げる。
       正式な着物のまっすぐな筒型だと、ぬいの丸いお腹に布が取られて
       前の合わせが引っ張られ、衿元が開いてしまう（2026-12-09 ユーザー指摘）。
       裾側に広がりを持たせるとお腹に沿って合わせが閉じ、衿元が首に沿いやすくなる。 */
    const flareK = clamp(L * 0.18, 0.3, 4); // 裾で片側が広がる量
    const kFlare = Math.hypot(L, flareK) / L; // 脇線が斜めになる分の長さの倍率
    const sideXat = (y) => flareK * (y / L); // 高さ y での脇線の外側への寄り
    let AH = clamp(Ae * 0.55, 1.5, Math.max(sd - 0.3, 1.2)); // 袖付けの長さ（脇の上部・縦の距離）
    AH = Math.min(AH, L - 1.2, (sd - 0.3) / kFlare); // 斜めに測った袖付けが袖の丈に収まるように
    const AHs = AH * kFlare; // 斜めに測った袖付けの長さ（前・後・袖で一致させる）
    if (sw < 2) warnings.push("袖の長さが短く、袖口がほとんど取れません。袖の長さを長くしてください。");
    if (2 * sd < Ae) warnings.push("袂の筒（袖丈×2）が腕回りより細くなります。袖丈（袂）を長くすると腕が通ります。");
    // 肩幅は「後ろ首ぐりの弧の長さ ≒ 首回り（ゆとり後）の半分」になるよう
    // 自動で決める（ぬいのサイズ・体形に追従させるため。2026-12-09 ユーザー提案。
    // 固定値だと大きいぬい・小さいぬいで首元の開きが合わなくなる）。
    // 後ろの首ぐりはTシャツ用でなく、背中に広がる浅い弧を着物専用に引く。
    const arcDepthK = clamp(Wb * 0.06, 0.5, 1.5); // 後ろ首ぐり弧の深さ
    const arcOfK = (s) => { // 肩幅 s のときの後ろ首ぐり弧
      const a = Wb / 2 - s;
      return cubicBez({ x: cx - a, y: 0 }, { x: cx - a + kB * a, y: arcDepthK * 0.95 }, { x: cx - kB * a, y: arcDepthK }, { x: cx, y: arcDepthK }, 16)
        .concat(cubicBez({ x: cx, y: arcDepthK }, { x: cx + kB * a, y: arcDepthK }, { x: cx + a - kB * a, y: arcDepthK * 0.95 }, { x: cx + a, y: 0 }, 16).slice(1));
    };
    const neckTargetK = Ne / 2; // 後ろ首ぐりの目標の長さ
    // 肩幅の上限は1cm（ぬいは肩がほぼなく、それ以上は寸法を取りすぎる。
    // 2026-12-09 ユーザー指摘）。目標に届かない場合は1cmで止め、
    // 後ろ首ぐりの弧は目標より長めになる（通常ケースなので警告はしない）。
    const sMinK = 0.5, sMaxK = Math.min(1.0, Math.max(sMinK, Wb / 2 - 1.5));
    let shoulderK;
    if (polyLen(arcOfK(sMinK)) <= neckTargetK) {
      shoulderK = sMinK;
      warnings.push("首回りが大きいため、肩幅を最小にしても後ろ首ぐりが首回りの半分より短くなります。");
    } else if (polyLen(arcOfK(sMaxK)) >= neckTargetK) {
      shoulderK = sMaxK; // 肩幅の上限1cmで頭打ち（後ろ弧は目標より長くなる）
    } else {
      let lo = sMinK, hi = sMaxK; // 弧の長さは肩幅が大きいほど短くなる
      for (let i = 0; i < 50; i++) { const mid = (lo + hi) / 2; if (polyLen(arcOfK(mid)) > neckTargetK) lo = mid; else hi = mid; }
      shoulderK = (lo + hi) / 2;
    }
    const neckX = shoulderK; // 脇から首元までの距離（肩線の長さ。前後で一致）
    const neckArcK = arcOfK(shoulderK);
    const Wf = Wb * 0.80; // 前身頃の幅（打ち合わせの深さを含む。重なりを多めに取る）
    const diagY = clamp(L * 0.35, 1.5, L - 1); // 打ち合わせの線が内側の端に届く高さ（ぬいは胴が短いので、人間より上の位置で終わらせる）
    const NP = { x: neckX, y: 0 }, DP = { x: Wf, y: diagY };
    const grainK = { grainY0: L * 0.35, grainY1: L * 0.65, labelY: L - 0.8 };
    /* つまみ（疑似縫い目）: 背中心とおくみ線は布一体のまま、5mmつまんで
       縫うことで本物らしい縫い目を作る。5mmのつまみは幅1cmを消費するので、
       型紙側に1cm分を足しておく（衿はつまんだ後の長さで作る）。 */
    const TUCK = 1.0, HALF_TUCK = TUCK / 2;
    // 裾と前あきの縦の縁は三つ折り始末にするため、縫い代を多めに取る
    const hemAllow = sa > 0 ? (Number.isFinite(o.kimonoHemAllowance) ? clamp(o.kimonoHemAllowance, 0, 3) : sa) : 0;
    // 後身頃: 中心で左右に0.5cmずつ広げて首ぐり弧もろとも1cm分を足す。
    // 肩線・脇線の長さは変わらない（半分ごとに平行移動するため）。
    const arcSpread = [];
    for (const p of neckArcK) {
      if (p.x < cx - 1e-9) arcSpread.push({ x: p.x - HALF_TUCK, y: p.y });
      else if (p.x > cx + 1e-9) arcSpread.push({ x: p.x + HALF_TUCK, y: p.y });
      else arcSpread.push({ x: p.x - HALF_TUCK, y: p.y }, { x: p.x + HALF_TUCK, y: p.y });
    }
    const backPtsK = [{ x: -HALF_TUCK, y: 0 }, ...arcSpread, { x: Wb + HALF_TUCK, y: 0 }, { x: Wb + HALF_TUCK + flareK, y: L }, { x: -HALF_TUCK - flareK, y: L }];
    const backEdgeAllow = backPtsK.map(() => sa);
    backEdgeAllow[backPtsK.length - 2] = hemAllow; // 裾の辺だけ三つ折り用に多め
    pieces.push({
      id: "kback", name: "後身頃（着物）", count: "1枚",
      pts: backPtsK, edgeAllow: backEdgeAllow,
      fill: "#ffffff", grainX: cx, ...grainK,
      seams: [
        seam("shoulder", [{ x: -HALF_TUCK, y: 0 }, arcSpread[0]]),
        seam("shoulder", [arcSpread[arcSpread.length - 1], { x: Wb + HALF_TUCK, y: 0 }]),
        seam("neck", arcSpread),
        seam("attach", [{ x: -HALF_TUCK, y: 0 }, { x: -HALF_TUCK - sideXat(AH), y: AH }]),
        seam("attach", [{ x: Wb + HALF_TUCK, y: 0 }, { x: Wb + HALF_TUCK + sideXat(AH), y: AH }]),
        seam("side", [{ x: -HALF_TUCK - sideXat(AH), y: AH }, { x: -HALF_TUCK - flareK, y: L }]),
        seam("side", [{ x: Wb + HALF_TUCK + sideXat(AH), y: AH }, { x: Wb + HALF_TUCK + flareK, y: L }]),
      ],
      guides: [ // 背中心のつまみ位置（真ん中の線が山、両側が縫う位置の目安）
        { x1: cx - HALF_TUCK, y1: arcDepthK, x2: cx - HALF_TUCK, y2: L },
        { x1: cx, y1: arcDepthK, x2: cx, y2: L },
        { x1: cx + HALF_TUCK, y1: arcDepthK, x2: cx + HALF_TUCK, y2: L },
      ],
      notches: [{ x: -HALF_TUCK - sideXat(AH), y: AH }, { x: Wb + HALF_TUCK + sideXat(AH), y: AH }], // 袖付けの下端の目安
    });
    // 前身頃: おくみ線は裾に対して垂直（縦の線）。打ち合わせの斜め線から
    // 裾まで縦に引き、その向こう側（おくみ側）を横に1cm押し出して
    // つまみ分を足す。裾の線は水平のまま。
    const okumiW = clamp(Be * 0.15, 2, Wf - 2); // おくみの幅
    const okumiX = Wf - okumiW; // おくみ線の位置（仕上がり）
    const DPf = { x: DP.x + TUCK, y: DP.y }; // つまみ分を足した後の打ち合わせの端
    const CORNERf = { x: Wf + TUCK, y: L }; // 同じく裾の内側の角
    const panelW = CORNERf.x; // 前身頃の型紙の幅（鏡像の基準）
    /* 斜め線は「つまんだ後に一直線」になるよう、つまみの帯の部分だけ
       水平な段を入れて描く。つまむと段が折り込まれて消え、仕上がりの
       斜め線は NP→DP の直線になる（段がないと、つまんだ帯の両端で
       斜め線に段差が出てしまう）。つまみのガイド3本の上端も段の高さでそろう。 */
    const yA = NP.y + ((okumiX - NP.x) / (DP.x - NP.x)) * (DP.y - NP.y); // 仕上がりの斜め線がおくみ線と交わる高さ
    const diagA = { x: okumiX, y: yA }; // 段の始まり（おくみ線の上端）
    const diagB = { x: okumiX + TUCK, y: yA }; // 段の終わり
    const frontPts = [{ x: 0, y: 0 }, NP, diagA, diagB, DPf, CORNERf, { x: -flareK, y: L }];
    // 合わせを留める位置の目安: 仕上がりの斜め線の55%地点（つまみの帯より外側なら型紙では+つまみ分）
    const tapeFin = { x: NP.x + (DP.x - NP.x) * 0.55, y: NP.y + (DP.y - NP.y) * 0.55 };
    const tapePt = { x: tapeFin.x > okumiX ? tapeFin.x + TUCK : tapeFin.x, y: tapeFin.y };
    const frontSeams = [
      seam("shoulder", [{ x: 0, y: 0 }, NP]),
      seam("neck", [NP, diagA, diagB, DPf]),
      seam("attach", [{ x: 0, y: 0 }, { x: -sideXat(AH), y: AH }]),
      seam("side", [{ x: -sideXat(AH), y: AH }, { x: -flareK, y: L }]),
    ];
    const frontGuides = [0, HALF_TUCK, TUCK].map((d) => { // おくみ線・山・おくみ側の折り位置（すべて縦、上端は段の高さ）
      const gx = okumiX + d;
      return { x1: gx, y1: yA, x2: gx, y2: L };
    });
    const frontEdgeAllow = frontPts.map(() => sa);
    frontEdgeAllow[4] = hemAllow; // 前あきの縦の辺（三つ折り用）
    frontEdgeAllow[5] = hemAllow; // 裾の辺（三つ折り用）
    pieces.push({
      id: "kfront", name: "前身頃（右・着物）", count: "1枚",
      pts: frontPts, edgeAllow: frontEdgeAllow, fill: "#ffffff", grainX: Wf * 0.35, ...grainK,
      seams: frontSeams, guides: frontGuides, notches: [tapePt, { x: -sideXat(AH), y: AH }],
    });
    const mirrorX = (pts, w) => pts.map((p) => ({ x: w - p.x, y: p.y }));
    // 左は鏡像＋点の並び反転に合わせて、辺ごとの縫い代も並べ替える
    const frontEdgeAllowL = frontEdgeAllow.map((_, j) => j < frontEdgeAllow.length - 1 ? frontEdgeAllow[frontEdgeAllow.length - 2 - j] : frontEdgeAllow[frontEdgeAllow.length - 1]);
    pieces.push({
      id: "kfront", name: "前身頃（左・着物）", count: "1枚",
      pts: mirrorX(frontPts, panelW).reverse(), edgeAllow: frontEdgeAllowL, fill: "#ffffff", grainX: panelW - Wf * 0.35, ...grainK,
      seams: frontSeams.map((s) => ({ ...s, pts: mirrorX(s.pts, panelW) })),
      guides: frontGuides.map((g) => ({ x1: panelW - g.x1, y1: g.y1, x2: panelW - g.x2, y2: g.y2 })),
      notches: [mirrorX([tapePt], panelW)[0], { x: panelW + sideXat(AH), y: AH }],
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
        { x: 0, y: 0 }, { x: sw - rr, y: 0 },
        ...arcPts(sw - rr, rr, rr, -Math.PI / 2, 0, 6).slice(1),
        { x: sw, y: 2 * sd - rr },
        ...arcPts(sw - rr, 2 * sd - rr, rr, 0, Math.PI / 2, 6).slice(1),
        { x: 0, y: 2 * sd },
      ],
      fill: "#ffffff",
      grainX: sw / 2, grainY0: sd * 0.7, grainY1: sd * 1.3, labelY: 2 * sd - 0.8,
      seams: [seam("attach", [{ x: 0, y: sd - AHs }, { x: 0, y: sd }, { x: 0, y: sd + AHs }])],
      fold: { from: { x: 0, y: sd }, to: { x: sw, y: sd } }, // 袖の上端になる折り
      notches: [{ x: 0, y: sd }, { x: sw, y: sd }],
    });
    // 衿: 斜めの付け線×2＋後ろの首ぐり弧の長さの帯。真ん中が輪（折り）。
    // 長さは「つまんだ後」の寸法（元の DP と元の首ぐり弧）で作り、
    // 端を折り返して入れ込むため、両端に1cmずつ余裕を足す。
    const collarEndExtra = 1.0; // 衿の端の余裕（片側）
    const diagLen = Math.hypot(DP.x - NP.x, DP.y - NP.y);
    const backArcLen = polyLen(neckArcK);
    const Lc = 2 * diagLen + backArcLen + 2 * collarEndExtra;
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
    kimonoInfo = { yuki, sleeveLength: sw, sleeveWidth: sw, sleeveDrop: sd, attach: AHs, collarLen: Lc, collarWidth: cwK, tuck: TUCK, okumiWidth: okumiW, collarEndExtra, hemAllowance: hemAllow, shoulder: shoulderK, flare: flareK };
  }

  /* --- ワンピース（スカートを付ける場合） ---
     身頃の裾＝ウエストとして、そこにスカートを付ける。着丈がウエスト位置になる。
     ウエスト1周（仕上がり）は「前 Wb ＋ 後ろ (cx+ov)×2 ＝ Be ＋ 重なり代」で、
     スカート側も同じ長さ（＋重なり代）で作り、背中の開きは身頃から続く。 */
  const isDress = o.garment === "gather" || o.garment === "circle";
  const skirtLen = clamp(o.skirtLength, 2, 40);
  let skirtInfo = null;
  if (isDress) {
    const front = pieces.find((p) => p.id === "body");
    front.seams.push(seam("waist", [{ x: Wb, y: L }, { x: 0, y: L }]));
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
      skirtInfo = { len: skirtLen, ratio, flatWidth: flatW };
    } else {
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
      skirtInfo = { len: skirtLen, rIn, R, angleDeg };
    }
  }

  /* --- 衿（オプション） ---
     衿ぐり1周（前弧＋袖の上辺＋後弧＋袖の上辺）の半分を1枚とし、左右2枚で付ける。
     背中心で開き（身頃の開きと続く）、前中心で左右が合う。
     平らに置いた製図（衿の付け線）: 後ろ弧（中心→端）→ 袖の上辺 → 前弧（端→中心）
     をつないだ曲線を内側の線とし、幅ぶん外側へ広げた線を外側の線とする。
     外側の法線は、肩の角で急に折れないよう前後の点からなだらかに取る。 */
  let collarInfo = null;
  if (o.garment !== "kimono" && (o.collar === "round" || o.collar === "regular")) {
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
    const inner = [...backHalf, sleeveEnd, ...frontTravel.slice(1)];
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
    const outer = inner.map((p, i) => {
      let w = cw;
      if (isRound) { // 丸衿: 前中心に向けて幅をなだらかに細く（丸い前端。先端は少し残して裁ち切り線が尖らないように）
        const remain = totalLen - cum[i];
        if (remain < 1.3) { const t = Math.max(remain / 1.3, 0); w = cw * (0.18 + 0.82 * (t * t * (3 - 2 * t))); }
      }
      return outerAt(i, w);
    });
    const standH = isRound ? 0 : Math.min(0.7, cw * 0.32); // レギュラーの台衿の高さ
    const foldLine = isRound ? null : inner.map((p, i) => outerAt(i, standH));
    const mkCollar = (name, tf) => {
      const pts = [...inner, ...[...outer].reverse()].map(tf);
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
        notches: [tf(inner[half])], // 衿ぐり端（肩の位置）の目安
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
    collarInfo = { type: o.collar, width: cw, innerLen: totalLen, stand: standH };
  }

  for (const p of pieces) {
    p.cutPts = sa > 0 ? (p.edgeAllow ? offsetPolygonVar(p.pts, p.edgeAllow) : offsetPolygon(p.pts, sa)) : null;
    // 輪（折り）の辺は縫い代を付けない: 折り線上の裁ち切り点を正しい位置に戻す
    if (p.cutPts && p.foldFix) for (const f of p.foldFix) p.cutPts[f.i] = f.pt;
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
