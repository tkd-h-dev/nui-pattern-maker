/**
 * 画面表示・SVG描画・ダウンロード配線。
 * 型紙の計算は src/pattern.js（window.NuiPattern）に任せ、ここは表示だけを行う。
 */
"use strict";
(function () {
  const $ = (id) => document.getElementById(id);
  /* 数値入力の定義表: [キー, 要素ID, 計算への渡し名, 既定値, 保存名（省略時はキー）]。
     入力欄を増やすときは index.html に欄を足してここに1行追加すれば、
     読み取り・保存・復元・イベント配線が全部ついてくる。 */
  const FIELDS = [
    ["chest", "inChest", "chest", 28.5],
    ["length", "inLength", "length", 6],
    ["neck", "inNeck", "neck", 20],
    ["arm", "inArm", "arm", 8],
    ["sleeve", "inSleeve", "sleeveLength", 3],
    ["ease", "inEase", "easePct", 10],
    ["easeArm", "inEaseArm", "armEasePct", 10],
    ["seam", "inSeam", "seamAllowance", 0.7],
    ["neckDepth", "inNeckDepth", "neckDepthAdj", 0],
    ["neckRound", "inNeckRound", "neckRoundness", 0.35],
    ["neckDepthF", "inNeckDepthF", "neckDepthAdjF", 0],
    ["neckDepthB", "inNeckDepthB", "neckDepthAdjB", 0],
    ["neckRoundF", "inNeckRoundF", "neckRoundnessF", 0],
    ["neckRoundB", "inNeckRoundB", "neckRoundnessB", 0],
    ["skirtLen", "inSkirtLen", "skirtLength", 6],
    ["gather", "inGather", "gatherRatio", 1.5],
    ["collarW", "inCollarW", "collarWidth", 1.8, "collarWidth"],
    ["roundTaper", "inRoundTaper", "roundTaper", 2.2],
    ["kimonoSleeve", "inKimonoSleeve", "kimonoSleeveLength", 4.2, "kimonoSleeveLength"],
    ["sleeveDrop", "inSleeveDrop", "sleeveDrop", 5],
    ["kimonoCollarW", "inKimonoCollarW", "kimonoCollarWidth", 0.5, "kimonoCollarWidth"],
    ["kimonoHem", "inKimonoHemAllow", "kimonoHemAllowance", 1.5, "kimonoHemAllowance"],
  ];
  const els = { preview: $("preview"), specs: $("specs"), warnings: $("warnings"), pdfStatus: $("pdfStatus"), btnSeam: $("btnSeam") };
  for (const [key, id] of FIELDS) els[key] = $(id);
  let seamOn = true;
  let garment = "tshirt";
  let collar = "none"; // 衿: none | round（丸衿）| regular（レギュラーカラー）
  let circleAngle = 360; // サーキュラースカートの広がり（度）
  let kimonoShape = "sitting"; // 着物のぬいの形: sitting（座り・末広がり）| standing（立ち・筒型）
  const PRESETS = {
    s: { chest: 24, length: 8, neck: 16, arm: 8, sleeve: 4.5 },
    m: { chest: 28.5, length: 6, neck: 20, arm: 8, sleeve: 3 }, // 基準 = ユーザーのぬいの実寸（2026-12-08）
    l: { chest: 44, length: 15, neck: 26, arm: 14, sleeve: 8.5 },
  };
  const num = (el, d) => { const v = parseFloat(el.value); return Number.isFinite(v) ? v : d; };
  const fmt = (v, n = 1) => v.toFixed(n);

  function readInputs() {
    const inputs = { seamOn, garment, circleAngle, collar, kimonoShape };
    for (const [key, , optName, def] of FIELDS) inputs[optName] = num(els[key], def);
    return inputs;
  }

  const INK = "#2b2b2b", SEW = "#bc4630";
  function ptsToPath(pts, close) {
    return pts.map((p, i) => (i === 0 ? "M" : "L") + p.x.toFixed(3) + "," + p.y.toFixed(3)).join("") + (close ? "Z" : "");
  }
  /** 1パーツ分のSVG（実線=裁ち切り線、赤破線=仕上がり線、●=合印、線=布目） */
  function pieceGroup(p) {
    let s = "";
    const outer = p.cutPts || p.pts;
    s += `<path d="${ptsToPath(outer, true)}" fill="${p.fill}" stroke="${INK}" stroke-width="0.07" stroke-linejoin="round"/>`;
    if (p.cutPts) s += `<path d="${ptsToPath(p.pts, true)}" fill="none" stroke="${SEW}" stroke-width="0.055" stroke-dasharray="0.42,0.26" stroke-linejoin="round"/>`;
    for (const sm of p.seams || []) s += `<path d="${ptsToPath(sm.pts, false)}" fill="none" stroke="${sm.color}" stroke-width="0.11" stroke-linecap="round" stroke-linejoin="round"/>`;
    s += `<line x1="${p.grainX}" y1="${p.grainY0}" x2="${p.grainX}" y2="${p.grainY1}" stroke="${INK}" stroke-width="0.045" opacity="0.55"/>`;
    for (const g of p.guides || []) s += `<line x1="${g.x1}" y1="${g.y1}" x2="${g.x2}" y2="${g.y2}" stroke="#5b6c61" stroke-width="0.05" stroke-dasharray="0.34,0.24" opacity="0.8"/>`;
    for (const g of p.altLines || []) s += `<line x1="${g.x1}" y1="${g.y1}" x2="${g.x2}" y2="${g.y2}" stroke="${INK}" stroke-width="0.055" stroke-dasharray="0.6,0.3" opacity="0.9"/>`; // 二つ折り用の裁ち切り線
    if (p.fold) { // 輪（折り）: 折り線は一点鎖線、マークは二重の半円（布側へ膨らむ）
      const f = p.fold;
      s += `<line x1="${f.from.x}" y1="${f.from.y}" x2="${f.to.x}" y2="${f.to.y}" stroke="${INK}" stroke-width="0.05" stroke-dasharray="0.55,0.2,0.14,0.2"/>`;
      const mx = (f.from.x + f.to.x) / 2, my = (f.from.y + f.to.y) / 2;
      let tx = f.to.x - f.from.x, ty = f.to.y - f.from.y;
      const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
      let nx = -ty, ny = tx;
      const bcx = p.bbF.x0 + p.bbF.w / 2, bcy = p.bbF.y0 + p.bbF.h / 2;
      if ((bcx - mx) * nx + (bcy - my) * ny < 0) { nx = -nx; ny = -ny; }
      const sweep = (tx * ny - ty * nx) < 0 ? 1 : 0;
      for (const rad of [0.3, 0.5]) {
        s += `<path d="M${(mx - tx * rad).toFixed(3)},${(my - ty * rad).toFixed(3)} A${rad},${rad} 0 0 ${sweep} ${(mx + tx * rad).toFixed(3)},${(my + ty * rad).toFixed(3)}" fill="none" stroke="${INK}" stroke-width="0.055"/>`;
      }
    }
    for (const n of p.notches || []) s += `<circle cx="${n.x}" cy="${n.y}" r="0.16" fill="${SEW}"/>`;
    s += `<text x="${p.bbF.x0 + p.bbF.w / 2}" y="${p.labelY}" font-size="0.62" text-anchor="middle" fill="${INK}" style="paint-order:stroke" stroke="#ffffff" stroke-width="0.14">${p.name}（${p.count}）</text>`;
    return s;
  }

  /** パーツのレイアウト（単位cm）。全部横に並べると横長になって画面で
   *  小さく表示されるため、行幅を変えて棚詰めを試し、全体の縦横比が
   *  画面に収まりやすい（横:縦 ≈ 1.05〜1.8）中で面積が小さいものを選ぶ
   *  （2026-12-16 ユーザー指摘）。パーツの並び順は変えない。 */
  function layout(r) {
    const gap = 1.2;
    const totalW = r.pieces.reduce((s, p) => s + p.bb.w + gap, 0) - gap;
    const maxW = Math.max(...r.pieces.map((p) => p.bb.w));
    const pack = (rowW) => {
      let x = 0, y = 0, rowH = 0, w = 0;
      const pos = r.pieces.map((p) => {
        if (x > 0 && x + p.bb.w > rowW) { x = 0; y += rowH + gap; rowH = 0; }
        const it = { p, tx: x - p.bb.x0, ty: y - p.bb.y0 };
        x += p.bb.w + gap; rowH = Math.max(rowH, p.bb.h); w = Math.max(w, x - gap);
        return it;
      });
      return { pos, w, h: y + rowH };
    };
    let best = null;
    for (let rowW = maxW; rowW <= totalW; rowW += 0.5) {
      const lay = pack(rowW);
      const aspect = lay.w / lay.h;
      const penalty = aspect > 1.8 ? aspect / 1.8 : aspect < 1.05 ? 1.05 / aspect : 1;
      const score = lay.w * lay.h * penalty;
      if (!best || score < best.score) best = { ...lay, score };
    }
    return best;
  }

  function fullSvg(r, realSize) {
    const lay = layout(r), pad = 0.8;
    const w = lay.w + pad * 2, h = lay.h + pad * 2 + 2.2;
    const sizeAttrs = realSize ? ` width="${(w * 10).toFixed(1)}mm" height="${(h * 10).toFixed(1)}mm"` : "";
    let s = `<svg xmlns="http://www.w3.org/2000/svg"${sizeAttrs} viewBox="0 0 ${w.toFixed(2)} ${h.toFixed(2)}" font-family="sans-serif">`;
    s += `<rect x="0" y="0" width="100%" height="100%" fill="#ffffff"/>`;
    for (const it of lay.pos) s += `<g transform="translate(${(it.tx + pad).toFixed(2)},${(it.ty + pad).toFixed(2)})">${pieceGroup(it.p)}</g>`;
    const cy = lay.h + pad * 2 + 0.4;
    s += `<g><rect x="${pad}" y="${cy.toFixed(2)}" width="5" height="0.9" fill="none" stroke="${INK}" stroke-width="0.05"/>` +
      `<text x="${pad + 5.3}" y="${(cy + 0.68).toFixed(2)}" font-size="0.55" fill="${INK}">実寸チェック：この四角の横幅が5cmなら正しい縮尺です</text></g>`;
    return s + "</svg>";
  }

  function render() {
    // 種類に応じて関係する入力だけ見せる（スカート丈はワンピース時、倍率はギャザー時、
    // 広がりはサーキュラー時、袖の長さと袂の長さは着物時。着物では通常の袖丈と衿セレクタを隠す）
    const kimono = garment === "kimono";
    // ワンピースの着丈は普通スカート込みの全長なので、身頃側の入力は
    // 「身頃の長さ（ウエスト位置まで）」と表示する（2026-12-16 ユーザー指摘）
    const dress = garment === "gather" || garment === "circle";
    $("lblLength").innerHTML = dress
      ? `身頃の長さ <span class="hint">cm・ウエスト位置まで</span>`
      : `着丈 <span class="hint">cm</span>`;
    $("fldSkirtLen").style.display = garment === "tshirt" || kimono ? "none" : "";
    $("fldGather").style.display = garment === "gather" ? "" : "none";
    $("fldAngle").style.display = garment === "circle" ? "" : "none";
    $("fldSleeve").style.display = kimono ? "none" : "";
    $("fldCollar").style.display = kimono ? "none" : "";
    $("fldKimonoShape").style.display = kimono ? "" : "none";
    $("fldKimonoSleeve").style.display = kimono ? "" : "none";
    $("fldSleeveDrop").style.display = kimono ? "" : "none";
    $("fldKimonoCollar").style.display = kimono ? "" : "none";
    $("fldKimonoHem").style.display = kimono ? "" : "none";
    const showRoundTaper = !kimono && collar === "round"; // 丸衿のカーブは丸衿のときだけ
    $("lblRoundTaper").style.display = showRoundTaper ? "" : "none";
    $("inRoundTaper").style.display = showRoundTaper ? "" : "none";
    // 着物では効かない入力をグレーにする（シャツ用の衿の幅・首ぐりの深さ全部と丸み（前だけ）。
    // 首回りは肩幅の自動調整に、丸み（共通・後ろだけ）は後ろ首ぐりの弧に効くのでグレーにしない）
    const dimIds = kimono ? ["inCollarW", "inNeckDepth", "inNeckDepthF", "inNeckDepthB", "inNeckRoundF"] : [];
    for (const id of ["inCollarW", "inNeckDepth", "inNeckDepthF", "inNeckDepthB", "inNeckRoundF"]) {
      const el = $(id); if (!el) continue;
      const off = dimIds.includes(id);
      el.disabled = off;
      el.classList.toggle("dim", off);
      const lab = document.querySelector(`label[for="${id}"]`);
      if (lab) lab.classList.toggle("dim", off);
    }
    const r = window.NuiPattern.computePattern(readInputs());
    els.preview.innerHTML = fullSvg(r, false);
    const usedSeams = new Set(r.pieces.flatMap((p) => (p.seams || []).map((s) => s.type))); // 凡例は実際に使われている種別だけ
    els.specs.innerHTML =
      `<table>
        <tr><th>出来上がり胴回り</th><td>${fmt(r.Be)} cm</td><th>脇の深さ（首元→脇）</th><td>${fmt(r.raglan.depth)} cm</td></tr>
        <tr><th>首ぐり幅（前後共通）</th><td>${fmt(r.neckW)} cm</td><th>首ぐり深さ</th><td>前 ${fmt(r.neckDF)} cm ／ 後ろ ${fmt(r.neckDB)} cm</td></tr>
        <tr><th>袖の付け根幅</th><td>${fmt(r.Ws)} cm</td><th>袖口幅</th><td>${fmt(r.sleeve.cuffWidth)} cm</td></tr>
        ${r.kimono ? `<tr><th>着物</th><td colspan="3">袖の長さ ${fmt(r.kimono.sleeveLength)} cm（裄丈 ${fmt(r.kimono.yuki)} cm）・袂の長さ ${fmt(r.kimono.sleeveDrop)} cm・袖付け ${fmt(r.kimono.attach)} cm（わずかに斜めの浅いV字で、袖の付け線も同じ形に裁断）・肩線なし（肩で折る一体型、肩の折り ${fmt(r.kimono.shoulder)} cm）・後ろ首ぐり ${fmt(r.kimono.neckArc)} cm（首回り（ゆとり後）の半分に一致）・ぬいの形は${r.kimono.shape === "standing" ? "立ち（筒型・脇線は直線）" : "座り（末広がり）"}で裾の広がり 片側 ${fmt(r.kimono.flare)} cm・衿の長さ ${fmt(r.kimono.collarLen)} cm（型紙は半分・輪で、輪の位置が後ろ中心。仕上がり幅 ${fmt(r.kimono.collarWidth)} cm・端を折り返して入れ込むため両端に1cmずつ余裕つき）。裾と前あきの縦の縁は、実線が三つ折り用（${fmt(r.kimono.hemAllowance)} cm）、内側の破線が二つ折り用（${fmt(r.inputs.sa)} cm）の裁ち切り線です。背中心は左右の身頃を縫い合わせます。身頃の破線は肩の折り線です。前身頃のおくみ線は、破線の真ん中の線を山にして5mmつまんで縫う前提で、その分（1cm）幅を足してあります（衿の付け線はつまんだ後の長さ）。合わせは前身頃の合わせ目（●印）の位置に小さなマジックテープかスナップを付けると安定します</td></tr>`
        : `<tr><th>ラグラン線 身頃 ⇔ 袖</th><td colspan="3">${fmt(r.lengths.raglanBody, 2)} cm ⇔ ${fmt(r.lengths.raglanSleeve, 2)} cm（差 ${fmt(r.lengths.raglanDiff, 2)} cm）</td></tr>
        <tr><th>後身頃の重なり（マジックテープ）</th><td colspan="3">重なる帯の幅 ${fmt(r.velcro.band)} cm（片側の重なり代 ${fmt(r.velcro.each)} cm）</td></tr>`}
        ${r.skirt ? `<tr><th>スカート丈／着丈</th><td>${fmt(r.skirt.len)} cm／身頃と合わせて ${fmt(r.inputs.L + r.skirt.len)} cm</td><th>${r.garment === "gather" ? "ギャザー倍率" : "広がり／スカート外径"}</th><td>${r.garment === "gather" ? `${fmt(r.skirt.ratio)} 倍（布幅 ${fmt(r.skirt.flatWidth)} cm）` : `${r.skirt.angleDeg}°・半径 ${fmt(r.skirt.R)} cm（内円半径 ${fmt(r.skirt.rIn)} cm）・型紙は半分（輪）`}</td></tr>` : ""}
        ${r.collar ? `<tr><th>衿</th><td colspan="3">${r.collar.type === "round" ? "丸衿" : "レギュラーカラー"}・幅 ${fmt(r.collar.width)} cm${r.collar.type === "regular" ? `（台衿 ${fmt(r.collar.stand)} cm・破線が折り線）・襟先 ${fmt(r.collar.pointLen)} cm・開き約${Math.round(r.collar.opening)}°` : `・カーブ ${fmt(r.collar.taper)} cm`}・付け線は片側 ${fmt(r.collar.innerLen, 2)} cm（衿ぐり半周と一致）</td></tr>` : ""}
      </table>` +
      `<p class="seam-legend">縫い合わせる線は色で対応しています（同じ色同士を縫います）: ` +
      Object.entries(r.seamTypes).filter(([k]) => usedSeams.has(k)).map(([, t]) => `<span class="seam-chip" style="border-color:${t.color}"></span>${t.label}`).join("　") + `</p>`;
    els.warnings.innerHTML = r.warnings.map((w) => `<p>${w}</p>`).join("");
    return r;
  }

  for (const [key] of FIELDS) els[key].addEventListener("input", render);
  /* セグメント選択（data-○○ のボタン群）の配線と表示同期 */
  function wireSeg(attr, onPick) {
    const btns = document.querySelectorAll(`[data-${attr}]`);
    btns.forEach((btn) => btn.addEventListener("click", () => {
      onPick(btn.dataset[attr]);
      btns.forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
      render();
    }));
  }
  function syncSeg(attr, value) {
    document.querySelectorAll(`[data-${attr}]`).forEach((b) => b.setAttribute("aria-pressed", String(b.dataset[attr] === String(value))));
  }
  wireSeg("collar", (v) => {
    collar = v;
    if (collar === "round") els.collarW.value = 1.8; // 種類ごとの標準の幅に合わせる
    if (collar === "regular") els.collarW.value = 2.4;
  });
  wireSeg("garment", (v) => { garment = v; });
  wireSeg("angle", (v) => { circleAngle = Number(v) || 360; });
  wireSeg("kshape", (v) => { kimonoShape = v; });
  els.btnSeam.addEventListener("click", () => {
    seamOn = !seamOn;
    els.btnSeam.setAttribute("aria-pressed", String(seamOn));
    els.btnSeam.textContent = seamOn ? "縫い代あり" : "縫い代なし";
    render();
  });
  document.querySelectorAll("[data-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const p = PRESETS[btn.dataset.preset];
      els.chest.value = p.chest; els.length.value = p.length; els.neck.value = p.neck;
      els.arm.value = p.arm; els.sleeve.value = p.sleeve;
      els.neckDepth.value = 0; els.neckRound.value = 0.35; // 形の微調整はプリセットで初期値に戻す
      els.neckDepthF.value = 0; els.neckDepthB.value = 0; els.neckRoundF.value = 0; els.neckRoundB.value = 0;
      collar = "none"; // 衿も初期値（なし）に戻す
      syncSeg("collar", collar);
      document.querySelectorAll("[data-preset]").forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
      render();
    });
  });
  /* 寸法の保存（名前付き。保存先は presets.json またはブラウザ。
     寸法・ゆとり・縫い代・衿の微調整・スカート設定・種類・広がりを一式で覚える） */
  const LS_KEY = "nuiPatternPresets.v1";
  const presetNameEl = $("presetName"), presetListEl = $("presetList"), presetMsgEl = $("presetMsg");
  function collectSettings() {
    const s = { garment, circleAngle, seamOn, collar, kimonoShape };
    for (const [key, , , , saveName] of FIELDS) s[saveName || key] = els[key].value;
    return s;
  }
  function applySettings(s) {
    if (!s) return;
    const set = (el, v) => { if (v !== undefined && v !== null && v !== "") el.value = v; };
    for (const [key, , , , saveName] of FIELDS) set(els[key], s[saveName || key]);
    if ((s.kimonoSleeveLength === undefined || s.kimonoSleeveLength === null || s.kimonoSleeveLength === "") && s.yuki !== undefined) {
      // 旧形式の保存（裄丈）からは、脇から袖口までの長さへ換算する
      const halfBody = (parseFloat(els.chest.value) * (1 + parseFloat(els.ease.value) / 100)) / 4;
      const converted = parseFloat(s.yuki) - halfBody;
      if (Number.isFinite(converted)) els.kimonoSleeve.value = Math.max(1, converted).toFixed(1);
    }
    if ((s.kimonoCollarWidth === undefined || s.kimonoCollarWidth === null || s.kimonoCollarWidth === "") && s.garment === "kimono" && s.collarWidth !== undefined) {
      set(els.kimonoCollarW, s.collarWidth); // 旧形式の保存（共用の衿の幅）から引き継ぐ
    }
    if (s.collar) collar = s.collar;
    if (s.garment) garment = s.garment;
    if (s.circleAngle) circleAngle = s.circleAngle;
    if (s.kimonoShape) kimonoShape = s.kimonoShape;
    if (typeof s.seamOn === "boolean") {
      seamOn = s.seamOn;
      els.btnSeam.setAttribute("aria-pressed", String(seamOn));
      els.btnSeam.textContent = seamOn ? "縫い代あり" : "縫い代なし";
    }
    syncSeg("garment", garment);
    syncSeg("collar", collar);
    syncSeg("angle", circleAngle);
    syncSeg("kshape", kimonoShape);
    render();
  }
  /* 保存先: サーバー経由で開いているときはプロジェクト内の presets.json
     （起動時に自動で読み込む）。ファイルを直接開いたときはブラウザ保存に
     フォールバックし、次にサーバー経由で開いたときにファイルへ引き継ぐ。 */
  let presetMap = {};
  let storageMode = "browser"; // "file" | "browser"
  function loadLocalPresets() { try { return JSON.parse(localStorage.getItem(LS_KEY)) || {}; } catch (e) { return {}; } }
  function persistPresets() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(presetMap)); } catch (e) { /* 書けなくても続行 */ }
    if (storageMode === "file") {
      fetch("/api/presets", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(presetMap) }).catch(() => {});
    }
  }
  function refreshPresetList(selectName) {
    const names = Object.keys(presetMap);
    presetListEl.innerHTML = "";
    if (!names.length) {
      const op = new Option("（保存なし）", ""); op.disabled = true; presetListEl.appendChild(op);
    } else {
      for (const n of names) presetListEl.appendChild(new Option(n, n));
      if (selectName && names.includes(selectName)) presetListEl.value = selectName;
    }
    $("btnLoadPreset").disabled = !names.length;
    $("btnDelPreset").disabled = !names.length;
  }
  async function initPresets() {
    try {
      const res = await fetch("/api/presets");
      if (res.ok) {
        const data = await res.json();
        if (data && typeof data === "object" && !Array.isArray(data)) {
          presetMap = data;
          storageMode = "file";
          const local = loadLocalPresets();
          if (!Object.keys(presetMap).length && Object.keys(local).length) {
            presetMap = local; // 以前ブラウザに保存していた分を引き継ぐ
            persistPresets();
          }
        }
      }
    } catch (e) { /* サーバーなし → ブラウザ保存を使う */ }
    if (storageMode !== "file") presetMap = loadLocalPresets();
    refreshPresetList();
    presetMsgEl.textContent = storageMode === "file"
      ? "保存先: プロジェクト内の presets.json（開くたび自動で読み込みます）"
      : "保存先: このブラウザ（npm run serve で開くと presets.json に保存されます）";
  }
  $("btnSavePreset").addEventListener("click", () => {
    const name = presetNameEl.value.trim();
    if (!name) { presetMsgEl.textContent = "名前を入れてから保存してください。"; return; }
    if (name in presetMap && !window.confirm(`「${name}」はすでに保存されています。上書きしますか？`)) {
      presetMsgEl.textContent = "上書きをやめました。";
      return;
    }
    const existed = name in presetMap;
    presetMap[name] = collectSettings();
    persistPresets();
    refreshPresetList(name);
    presetMsgEl.textContent = (existed ? `「${name}」を上書き保存しました。` : `「${name}」を保存しました。`)
      + (storageMode === "file" ? "（presets.json）" : "（ブラウザ）");
  });
  $("btnLoadPreset").addEventListener("click", () => {
    const name = presetListEl.value;
    if (!name || !presetMap[name]) return;
    applySettings(presetMap[name]);
    presetNameEl.value = name;
    presetMsgEl.textContent = `「${name}」を読み込みました。`;
  });
  $("btnDelPreset").addEventListener("click", () => {
    const name = presetListEl.value;
    if (!name || !(name in presetMap)) return;
    if (!window.confirm(`「${name}」を削除しますか？`)) {
      presetMsgEl.textContent = "削除をやめました。";
      return;
    }
    delete presetMap[name];
    persistPresets();
    refreshPresetList();
    presetMsgEl.textContent = `「${name}」を削除しました。`;
  });
  refreshPresetList();
  initPresets();

  $("btnSvg").addEventListener("click", () => {
    const blob = new Blob([fullSvg(render(), true)], { type: "image/svg+xml" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = "nui-patterner.svg"; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  });
  $("btnPdf").addEventListener("click", async (ev) => {
    const btn = ev.currentTarget;
    btn.disabled = true;
    els.pdfStatus.textContent = "PDFを作成しています…";
    try {
      await window.NuiPdf.downloadPdf(render(), pieceGroup);
      els.pdfStatus.textContent = "PDFをダウンロードしました。印刷は「実際のサイズ／100％」で、各ページ下部の5cmチェックを定規で確かめてください。";
    } catch (e) {
      els.pdfStatus.textContent = "PDFの作成に失敗しました。SVGをダウンロードして印刷しても同じ実寸で出せます。";
    } finally { btn.disabled = false; }
  });

  window.NuiRender = { pieceGroup, layout, fullSvg };
  render();
})();
