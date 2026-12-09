/**
 * 画面表示・SVG描画・ダウンロード配線。
 * 型紙の計算は src/pattern.js（window.NuiPattern）に任せ、ここは表示だけを行う。
 */
"use strict";
(function () {
  const $ = (id) => document.getElementById(id);
  const els = {
    chest: $("inChest"), length: $("inLength"), neck: $("inNeck"), arm: $("inArm"),
    sleeve: $("inSleeve"), ease: $("inEase"), easeArm: $("inEaseArm"), seam: $("inSeam"),
    neckDepth: $("inNeckDepth"), neckRound: $("inNeckRound"),
    neckDepthF: $("inNeckDepthF"), neckDepthB: $("inNeckDepthB"),
    neckRoundF: $("inNeckRoundF"), neckRoundB: $("inNeckRoundB"),
    skirtLen: $("inSkirtLen"), gather: $("inGather"), collarW: $("inCollarW"),
    kimonoSleeve: $("inKimonoSleeve"), sleeveDrop: $("inSleeveDrop"), kimonoCollarW: $("inKimonoCollarW"), kimonoHem: $("inKimonoHemAllow"),
    preview: $("preview"), specs: $("specs"), warnings: $("warnings"),
    pdfStatus: $("pdfStatus"), btnSeam: $("btnSeam"),
  };
  let seamOn = true;
  let garment = "tshirt";
  let collar = "none"; // 衿: none | round（丸衿）| regular（レギュラーカラー）
  let circleAngle = 360; // サーキュラースカートの広がり（度）
  const PRESETS = {
    s: { chest: 24, length: 8, neck: 16, arm: 8, sleeve: 4.5 },
    m: { chest: 28.5, length: 6, neck: 20, arm: 8, sleeve: 3 }, // 基準 = ユーザーのぬいの実寸（2026-12-08）
    l: { chest: 44, length: 15, neck: 26, arm: 14, sleeve: 8.5 },
  };
  const num = (el, d) => { const v = parseFloat(el.value); return Number.isFinite(v) ? v : d; };
  const fmt = (v, n = 1) => v.toFixed(n);

  function readInputs() {
    return {
      chest: num(els.chest, 28.5), length: num(els.length, 6), neck: num(els.neck, 20),
      arm: num(els.arm, 8), sleeveLength: num(els.sleeve, 3),
      easePct: num(els.ease, 10), armEasePct: num(els.easeArm, 10), seamAllowance: num(els.seam, 0.7), seamOn,
      neckDepthAdj: num(els.neckDepth, 0), neckRoundness: num(els.neckRound, 0.35),
      neckDepthAdjF: num(els.neckDepthF, 0), neckDepthAdjB: num(els.neckDepthB, 0),
      neckRoundnessF: num(els.neckRoundF, 0), neckRoundnessB: num(els.neckRoundB, 0),
      garment, skirtLength: num(els.skirtLen, 6), gatherRatio: num(els.gather, 1.5), circleAngle,
      collar, collarWidth: num(els.collarW, 1.8),
      kimonoSleeveLength: num(els.kimonoSleeve, 4.2), sleeveDrop: num(els.sleeveDrop, 5),
      kimonoCollarWidth: num(els.kimonoCollarW, 0.5),
      kimonoHemAllowance: num(els.kimonoHem, 1.5),
    };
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

  /** パーツを横に並べたレイアウト（単位cm） */
  function layout(r) {
    let x = 0, h = 0;
    const pos = r.pieces.map((p) => {
      const it = { p, tx: x - p.bb.x0, ty: -p.bb.y0 };
      x += p.bb.w + 1.2; h = Math.max(h, p.bb.h);
      return it;
    });
    return { pos, w: x - 1.2, h };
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
    $("fldSkirtLen").style.display = garment === "tshirt" || kimono ? "none" : "";
    $("fldGather").style.display = garment === "gather" ? "" : "none";
    $("fldAngle").style.display = garment === "circle" ? "" : "none";
    $("fldSleeve").style.display = kimono ? "none" : "";
    $("fldCollar").style.display = kimono ? "none" : "";
    $("fldKimonoSleeve").style.display = kimono ? "" : "none";
    $("fldSleeveDrop").style.display = kimono ? "" : "none";
    $("fldKimonoCollar").style.display = kimono ? "" : "none";
    $("fldKimonoHem").style.display = kimono ? "" : "none";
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
    els.specs.innerHTML =
      `<table>
        <tr><th>出来上がり胴回り</th><td>${fmt(r.Be)} cm</td><th>脇の深さ（首元→脇）</th><td>${fmt(r.raglan.depth)} cm</td></tr>
        <tr><th>首ぐり幅（前後共通）</th><td>${fmt(r.neckW)} cm</td><th>首ぐり深さ</th><td>前 ${fmt(r.neckDF)} cm ／ 後ろ ${fmt(r.neckDB)} cm</td></tr>
        <tr><th>袖の付け根幅</th><td>${fmt(r.Ws)} cm</td><th>袖口幅</th><td>${fmt(r.sleeve.cuffWidth)} cm</td></tr>
        ${r.kimono ? `<tr><th>着物</th><td colspan="3">袖の長さ ${fmt(r.kimono.sleeveLength)} cm（裄丈 ${fmt(r.kimono.yuki)} cm）・袂の長さ ${fmt(r.kimono.sleeveDrop)} cm・袖付け ${fmt(r.kimono.attach)} cm（わずかに斜めの浅いV字で、袖の付け線も同じ形に裁断）・肩線なし（肩で折る一体型、肩の折り ${fmt(r.kimono.shoulder)} cm）・肩ダーツは折り線全体を底辺に、深さ ${fmt(r.kimono.dartDepth)} cmで前後に取る（型紙は変えず、縫うときに肩を小さくする）・後ろ首ぐり ${fmt(r.kimono.neckArc)} cm（首回り（ゆとり後）の半分に一致）・裾の末広がり 片側 ${fmt(r.kimono.flare)} cm・衿の長さ ${fmt(r.kimono.collarLen)} cm（型紙は半分・輪で、輪の位置が後ろ中心。仕上がり幅 ${fmt(r.kimono.collarWidth)} cm・端を折り返して入れ込むため両端に1cmずつ余裕つき）。裾と前あきの縦の縁は、実線が三つ折り用（${fmt(r.kimono.hemAllowance)} cm）、内側の破線が二つ折り用（${fmt(r.inputs.sa)} cm）の裁ち切り線です。背中心は左右の身頃を縫い合わせます。身頃の破線は肩の折り線です。前身頃のおくみ線は、破線の真ん中の線を山にして5mmつまんで縫う前提で、その分（1cm）幅を足してあります（衿の付け線はつまんだ後の長さ）。合わせは前身頃の合わせ目（●印）の位置に小さなマジックテープかスナップを付けると安定します</td></tr>`
        : `<tr><th>ラグラン線 身頃 ⇔ 袖</th><td colspan="3">${fmt(r.lengths.raglanBody, 2)} cm ⇔ ${fmt(r.lengths.raglanSleeve, 2)} cm（差 ${fmt(r.lengths.raglanDiff, 2)} cm）</td></tr>
        <tr><th>後身頃の重なり（マジックテープ）</th><td colspan="3">重なる帯の幅 ${fmt(r.velcro.band)} cm（片側の重なり代 ${fmt(r.velcro.each)} cm）</td></tr>`}
        ${r.skirt ? `<tr><th>スカート丈</th><td>${fmt(r.skirt.len)} cm</td><th>${r.garment === "gather" ? "ギャザー倍率" : "広がり／スカート外径"}</th><td>${r.garment === "gather" ? `${fmt(r.skirt.ratio)} 倍（布幅 ${fmt(r.skirt.flatWidth)} cm）` : `${r.skirt.angleDeg}°・半径 ${fmt(r.skirt.R)} cm（内円半径 ${fmt(r.skirt.rIn)} cm）・型紙は半分（輪）`}</td></tr>` : ""}
        ${r.collar ? `<tr><th>衿</th><td colspan="3">${r.collar.type === "round" ? "丸衿" : "レギュラーカラー"}・幅 ${fmt(r.collar.width)} cm${r.collar.type === "regular" ? `（台衿 ${fmt(r.collar.stand)} cm・破線が折り線）` : ""}・付け線は片側 ${fmt(r.collar.innerLen, 2)} cm（衿ぐり半周と一致）</td></tr>` : ""}
      </table>` +
      `<p class="seam-legend">縫い合わせる線は色で対応しています（同じ色同士を縫います）: ` +
      Object.values(r.seamTypes).map((t) => `<span class="seam-chip" style="border-color:${t.color}"></span>${t.label}`).join("　") + `</p>`;
    els.warnings.innerHTML = r.warnings.map((w) => `<p>${w}</p>`).join("");
    return r;
  }

  for (const el of [els.chest, els.length, els.neck, els.arm, els.sleeve, els.ease, els.easeArm, els.seam, els.neckDepth, els.neckRound, els.neckDepthF, els.neckDepthB, els.neckRoundF, els.neckRoundB, els.skirtLen, els.gather, els.collarW, els.kimonoSleeve, els.sleeveDrop, els.kimonoCollarW, els.kimonoHem]) {
    el.addEventListener("input", render);
  }
  document.querySelectorAll("[data-collar]").forEach((btn) => {
    btn.addEventListener("click", () => {
      collar = btn.dataset.collar;
      if (collar === "round") els.collarW.value = 1.8; // 種類ごとの標準の幅に合わせる
      if (collar === "regular") els.collarW.value = 2.4;
      document.querySelectorAll("[data-collar]").forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
      render();
    });
  });
  document.querySelectorAll("[data-garment]").forEach((btn) => {
    btn.addEventListener("click", () => {
      garment = btn.dataset.garment;
      document.querySelectorAll("[data-garment]").forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
      render();
    });
  });
  document.querySelectorAll("[data-angle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      circleAngle = Number(btn.dataset.angle) || 360;
      document.querySelectorAll("[data-angle]").forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
      render();
    });
  });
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
      document.querySelectorAll("[data-collar]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.collar === collar)));
      document.querySelectorAll("[data-preset]").forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
      render();
    });
  });
  /* 寸法の保存（名前付き。保存先は presets.json またはブラウザ。
     寸法・ゆとり・縫い代・衿の微調整・スカート設定・種類・広がりを一式で覚える） */
  const LS_KEY = "nuiPatternPresets.v1";
  const presetNameEl = $("presetName"), presetListEl = $("presetList"), presetMsgEl = $("presetMsg");
  function collectSettings() {
    return {
      chest: els.chest.value, length: els.length.value, neck: els.neck.value, arm: els.arm.value,
      sleeve: els.sleeve.value, ease: els.ease.value, easeArm: els.easeArm.value, seam: els.seam.value,
      neckDepth: els.neckDepth.value, neckRound: els.neckRound.value,
      neckDepthF: els.neckDepthF.value, neckDepthB: els.neckDepthB.value,
      neckRoundF: els.neckRoundF.value, neckRoundB: els.neckRoundB.value,
      skirtLen: els.skirtLen.value, gather: els.gather.value,
      garment, circleAngle, seamOn, collar, collarWidth: els.collarW.value,
      kimonoSleeveLength: els.kimonoSleeve.value, sleeveDrop: els.sleeveDrop.value,
      kimonoCollarWidth: els.kimonoCollarW.value,
      kimonoHemAllowance: els.kimonoHem.value,
    };
  }
  function applySettings(s) {
    if (!s) return;
    const set = (el, v) => { if (v !== undefined && v !== null && v !== "") el.value = v; };
    set(els.chest, s.chest); set(els.length, s.length); set(els.neck, s.neck); set(els.arm, s.arm);
    set(els.sleeve, s.sleeve); set(els.ease, s.ease); set(els.easeArm, s.easeArm); set(els.seam, s.seam);
    set(els.neckDepth, s.neckDepth); set(els.neckRound, s.neckRound);
    set(els.neckDepthF, s.neckDepthF); set(els.neckDepthB, s.neckDepthB);
    set(els.neckRoundF, s.neckRoundF); set(els.neckRoundB, s.neckRoundB);
    set(els.skirtLen, s.skirtLen); set(els.gather, s.gather);
    set(els.collarW, s.collarWidth);
    set(els.kimonoSleeve, s.kimonoSleeveLength);
    if ((s.kimonoSleeveLength === undefined || s.kimonoSleeveLength === null || s.kimonoSleeveLength === "") && s.yuki !== undefined) {
      // 旧形式の保存（裄丈）からは、脇から袖口までの長さへ換算する
      const halfBody = (parseFloat(els.chest.value) * (1 + parseFloat(els.ease.value) / 100)) / 4;
      const converted = parseFloat(s.yuki) - halfBody;
      if (Number.isFinite(converted)) els.kimonoSleeve.value = Math.max(1, converted).toFixed(1);
    }
    set(els.sleeveDrop, s.sleeveDrop);
    set(els.kimonoCollarW, s.kimonoCollarWidth);
    if ((s.kimonoCollarWidth === undefined || s.kimonoCollarWidth === null || s.kimonoCollarWidth === "") && s.garment === "kimono" && s.collarWidth !== undefined) {
      set(els.kimonoCollarW, s.collarWidth); // 旧形式の保存（共用の衿の幅）から引き継ぐ
    }
    set(els.kimonoHem, s.kimonoHemAllowance);
    if (s.collar) collar = s.collar;
    if (s.garment) garment = s.garment;
    if (s.circleAngle) circleAngle = s.circleAngle;
    if (typeof s.seamOn === "boolean") {
      seamOn = s.seamOn;
      els.btnSeam.setAttribute("aria-pressed", String(seamOn));
      els.btnSeam.textContent = seamOn ? "縫い代あり" : "縫い代なし";
    }
    document.querySelectorAll("[data-garment]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.garment === garment)));
    document.querySelectorAll("[data-collar]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.collar === collar)));
    document.querySelectorAll("[data-angle]").forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.angle) === circleAngle)));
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
