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
  garment: "tshirt",      // "tshirt" | "gather"（ワンピース＋ギャザースカート）| "circle"（ワンピース＋サーキュラースカート）
  skirtLength: 6,         // スカート丈 cm（ウエストから裾まで）
  gatherRatio: 2,         // ギャザー倍率（スカートの布幅 = ウエスト周り × この倍率）
  circleAngle: 360,       // サーキュラースカートの広がり角度（度）: 360=全円 270=3/4円 180=半円 90=1/4円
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
  const pieces = [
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
      /* サーキュラースカート: ウエスト1周が広がり角度 Φ（全円=360°〜1/4円=90°）
         の内円弧になる円環を、身頃と同じく 前1枚＋後ろ左右 の3枚に分ける
         （1枚の円環だと重なり代のぶん輪郭が自分と重なってしまうため）。
         後ろ右だけ重なり代の角度 ω を余分に取り、背中心で後ろ左に重なる。
         内半径 r = ウエスト Be / Φ。前中心は φ=π/2（下向き、y は下向き）。 */
      const angleDeg = clamp(o.circleAngle, 45, 360);
      const Phi = (angleDeg * Math.PI) / 180; // 広がり角度（ラジアン）
      const rIn = Be / Phi;
      const omega = o.velcroOverlap / rIn; // 重なり代ぶんの角度
      const R = rIn + skirtLen;
      const C = { x: R, y: R };
      const P = (rho, phi) => ({ x: C.x + rho * Math.cos(phi), y: C.y + rho * Math.sin(phi) });
      const sector = (a0, a1, n) => { // 円環セクターの輪郭（内弧→外弧→閉じる）
        const inner = [], outer = [];
        for (let i = 0; i <= n; i++) {
          const phi = a0 + ((a1 - a0) * i) / n;
          inner.push(P(rIn, phi)); outer.push(P(R, phi));
        }
        return { pts: [...inner, ...[...outer].reverse()], inner, outer };
      };
      // edgeA = a0 側の放射辺の種別、edgeB = a1 側の放射辺の種別
      const mkSkirt = (name, a0, a1, edgeA, edgeB, grain) => {
        const s = sector(a0, a1, 36);
        pieces.push({
          id: "skirt", name, count: "1枚",
          pts: s.pts, fill: "#ffffff",
          seams: [
            seam("waist", s.inner),
            seam(edgeA, [s.inner[0], s.outer[0]]),
            seam(edgeB, [s.inner[s.inner.length - 1], s.outer[s.outer.length - 1]]),
          ],
          notches: [P(rIn, (a0 + a1) / 2)], // 内弧の中点（向きの目安）
          ...grain,
        });
      };
      const FC = Math.PI / 2; // 前中心の方向
      const grainBack = (a0, a1) => { // 後ろパーツの布目・ラベルは扇の中ほどに置く
        const pm = P((rIn + R) / 2, (a0 + a1) / 2);
        return { grainX: pm.x, grainY0: pm.y - skirtLen / 3, grainY1: pm.y + skirtLen / 3, labelY: pm.y + 0.7 };
      };
      // 前（脇→前中心→脇、広がり Φ/2）: 両端とも脇線
      mkSkirt("スカート前（サーキュラー）", FC - Phi / 4, FC + Phi / 4, "side", "side",
        { grainX: C.x, grainY0: C.y + rIn + 0.6, grainY1: C.y + R - 1.6, labelY: C.y + R - 0.9 });
      // 後ろ左（左脇→背中心、Φ/4）: 背中心側が合わせ
      mkSkirt("スカート後（左）", FC + Phi / 4, FC + Phi / 2, "side", "back", grainBack(FC + Phi / 4, FC + Phi / 2));
      // 後ろ右（背中心→右脇、Φ/4＋重なり代）: 重なり代ぶん背中心を越えて始まる。背中心側が合わせ
      mkSkirt("スカート後（右）", FC - Phi / 2 - omega, FC - Phi / 4, "back", "side", grainBack(FC - Phi / 2 - omega, FC - Phi / 4));
      skirtInfo = { len: skirtLen, rIn, R, angleDeg };
    }
  }

  for (const p of pieces) {
    p.cutPts = sa > 0 ? offsetPolygon(p.pts, sa) : null;
    p.bb = bbox(p.cutPts || p.pts);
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
    seamTypes: SEAM_TYPES, // 凡例用（種別 → ラベルと色）
  };
}

/* ブラウザ（global）と Node（module）の両方で使えるようにする */
if (typeof module !== "undefined" && module.exports) {
  module.exports = { computePattern, polyLen, offsetPolygon, linePts, DEFAULTS };
}
if (typeof window !== "undefined") {
  window.NuiPattern = { computePattern, polyLen, offsetPolygon, linePts, DEFAULTS };
}
