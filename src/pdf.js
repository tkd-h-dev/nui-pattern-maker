/**
 * 実寸PDF（A4分割）出力。jsPDF（CDN）をラスタ経由で使う。
 * 大きいパーツは重なり（10mm）付きでタイル分割し、＋マークとページ番号を付ける。
 *
 * スケールの目安:
 * - 表紙に 5cm チェック（四角）を入れる
 * - 型紙の全ページ下部にもスケール帯を入れ、5cmチェックと10cm定規で
 *   そのページ単体でも印刷縮尺を確認できるようにする
 */
"use strict";
(function () {
  const SCALE_STRIP_CM = 1.6; // 型紙ページ下部のスケール帯の高さ

  function svgToPng(svgStr, wMm, hMm) {
    return new Promise((resolve, reject) => {
      const scale = 200 / 25.4; // 200dpi
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(10, Math.round(wMm * scale));
      canvas.height = Math.max(10, Math.round(hMm * scale));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
      const url = URL.createObjectURL(new Blob([svgStr], { type: "image/svg+xml;charset=utf-8" }));
      const img = new Image();
      img.onload = () => { ctx.drawImage(img, 0, 0, canvas.width, canvas.height); URL.revokeObjectURL(url); resolve(canvas.toDataURL("image/png")); };
      img.onerror = (e) => { URL.revokeObjectURL(url); reject(e); };
      img.src = url;
    });
  }
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const fmt = (v, n = 1) => v.toFixed(n);

  /**
   * スケール帯のSVG断片。座標は絶対座標で、(vx, topY) から幅 vw の帯を描く。
   * 左: 横幅5cmのチェック四角 / 右（幅が足りる場合）: 10cm定規（1cm刻み）
   */
  function scaleStripSvg(vx, topY, vw) {
    let s = `<line x1="${vx.toFixed(2)}" y1="${topY.toFixed(2)}" x2="${(vx + vw).toFixed(2)}" y2="${topY.toFixed(2)}" stroke="#c8d2c8" stroke-width="0.04"/>`;
    // 5cmチェック四角
    const bx = vx + 0.4, by = topY + 0.35;
    s += `<rect x="${bx.toFixed(2)}" y="${by.toFixed(2)}" width="5" height="0.85" fill="none" stroke="#2b2b2b" stroke-width="0.055"/>`;
    s += `<text x="${(bx + 5.25).toFixed(2)}" y="${(by + 0.62).toFixed(2)}" font-size="0.52" fill="#2b2b2b">← 5cmチェック</text>`;
    // 10cm定規（帯の幅が足りる場合のみ、右寄せ）
    if (vw >= 17) {
      const rx = vx + vw - 10.2, ry = topY + 0.95;
      s += `<line x1="${rx.toFixed(2)}" y1="${ry.toFixed(2)}" x2="${(rx + 10).toFixed(2)}" y2="${ry.toFixed(2)}" stroke="#2b2b2b" stroke-width="0.05"/>`;
      for (let i = 0; i <= 10; i++) {
        const tx = rx + i, tall = i % 5 === 0 ? 0.34 : 0.2;
        s += `<line x1="${tx.toFixed(2)}" y1="${(ry - tall).toFixed(2)}" x2="${tx.toFixed(2)}" y2="${ry.toFixed(2)}" stroke="#2b2b2b" stroke-width="0.045"/>`;
      }
      s += `<text x="${(rx + 5).toFixed(2)}" y="${(ry - 0.48).toFixed(2)}" font-size="0.42" text-anchor="middle" fill="#2b2b2b">10cm</text>`;
    }
    return s;
  }

  function coverSvg(r) {
    const lines = [
      `出来上がり胴回り ${fmt(r.Be)}cm ／ 着丈 ${fmt(r.inputs.L)}cm ／ 袖丈 ${fmt(r.inputs.SL)}cm`,
      `ゆとり ${fmt(r.inputs.ease, 0)}% ／ ${r.inputs.sa > 0 ? `縫い代 ${fmt(r.inputs.sa)}cm付き` : "縫い代なし"}`,
      "身頃（前）1枚 ・ 後身頃（左・右）各1枚 ・ 袖（ラグラン）2枚",
      "ラグラン袖です。肩の縫い目はなく、首ぐりの端から脇への斜めの線（ラグラン線）で袖とつながります。",
      "後身頃は背中の真ん中で重ねてマジックテープで留めます（重なり代あり。破線が本当の中心線です）。",
      "",
      "印刷は「実際のサイズ／100％」で。",
      "まず下の 5cm チェックを定規で測ってください。",
      "型紙の各ページ下部にも 5cmチェック（広いページには定規も）が付いています。",
      "次のページから型紙です。大きいパーツは複数ページに分かれます。",
      "重なり部分の＋マークとページ番号を合わせて貼ってください。",
      "実線＝裁ち切り線、赤い破線＝仕上がり線、●＝合印です。",
    ];
    let t = "";
    lines.forEach((ln, i) => { t += `<text x="0.6" y="${(3.6 + i * 0.95).toFixed(2)}" font-size="0.72" fill="#243129">${esc(ln)}</text>`; });
    let s = `<svg xmlns="http://www.w3.org/2000/svg" width="190mm" height="250mm" viewBox="0 0 19 25" font-family="sans-serif">`;
    s += `<rect x="0" y="0" width="19" height="25" fill="#ffffff"/>`;
    s += `<text x="0.6" y="1.6" font-size="1.05" font-weight="700" fill="#2b2b2b">ぬいぐるみ用Tシャツ 型紙（実寸・A4）</text>`;
    s += `<text x="0.6" y="2.55" font-size="0.72" fill="#5b6c61">1ページ目：説明と縮尺チェック</text>` + t;
    s += `<rect x="0.6" y="16.1" width="5" height="1" fill="none" stroke="#2b2b2b" stroke-width="0.06"/>`;
    s += `<text x="6" y="16.75" font-size="0.68" fill="#2b2b2b">← この四角の横幅が 5cm なら正しい縮尺です</text>`;
    return s + "</svg>";
  }

  function tileSvg(p, pieceGroup, vx, vy, vw, vh, label) {
    const th = vh + SCALE_STRIP_CM; // スケール帯を含む全体の高さ
    let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${(vw * 10).toFixed(1)}mm" height="${(th * 10).toFixed(1)}mm" viewBox="${vx.toFixed(2)} ${vy.toFixed(2)} ${vw.toFixed(2)} ${th.toFixed(2)}" font-family="sans-serif">`;
    s += `<rect x="${vx.toFixed(2)}" y="${vy.toFixed(2)}" width="${vw.toFixed(2)}" height="${th.toFixed(2)}" fill="#ffffff"/>`;
    s += pieceGroup(p);
    for (const x of [vx + 0.7, vx + vw - 0.7]) for (const y of [vy + 0.7, vy + vh - 0.7]) {
      s += `<path d="M${(x - 0.35).toFixed(2)},${y.toFixed(2)} H${(x + 0.35).toFixed(2)} M${x.toFixed(2)},${(y - 0.35).toFixed(2)} V${(y + 0.35).toFixed(2)}" stroke="#2e5e4e" stroke-width="0.06" fill="none"/>`;
    }
    s += `<text x="${(vx + 0.35).toFixed(2)}" y="${(vy + 0.62).toFixed(2)}" font-size="0.58" font-weight="700" fill="#2b2b2b" style="paint-order:stroke" stroke="#ffffff" stroke-width="0.14">${esc(label)}</text>`;
    s += scaleStripSvg(vx, vy + vh, vw);
    return s + "</svg>";
  }

  async function downloadPdf(r, pieceGroup) {
    if (typeof window === "undefined" || !window.jspdf || !window.jspdf.jsPDF) throw new Error("jsPDF not loaded");
    const doc = new window.jspdf.jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
    const margin = 10, printW = 190, printH = 277, overlap = 10;
    const stripMm = SCALE_STRIP_CM * 10;
    const areaH = printH - stripMm; // 型紙部分に使える高さ（スケール帯の分を引く）
    doc.addImage(await svgToPng(coverSvg(r), 190, 250), "PNG", margin, margin, 190, 250);
    for (const p of r.pieces) {
      const wMm = p.bb.w * 10, hMm = p.bb.h * 10;
      const stepX = printW - overlap, stepY = areaH - overlap;
      let cols = Math.max(1, Math.ceil((wMm - overlap) / stepX));
      let rows = Math.max(1, Math.ceil((hMm - overlap) / stepY));
      if (wMm <= printW && hMm <= areaH) { cols = 1; rows = 1; }
      for (let ry = 0; ry < rows; ry++) for (let cx = 0; cx < cols; cx++) {
        const offX = cols === 1 ? 0 : cx * stepX, offY = rows === 1 ? 0 : ry * stepY;
        const tileW = Math.min(printW, wMm - offX), tileH = Math.min(areaH, hMm - offY);
        if (tileW <= 0 || tileH <= 0) continue;
        const label = `${p.name}（${p.count}）` + (cols * rows > 1 ? ` ― ${ry + 1}行目・${cx + 1}列目 / 全${cols * rows}枚` : "");
        const png = await svgToPng(tileSvg(p, pieceGroup, p.bb.x0 + offX / 10, p.bb.y0 + offY / 10, tileW / 10, tileH / 10, label), tileW, tileH + stripMm);
        doc.addPage();
        doc.addImage(png, "PNG", margin, margin, tileW, tileH + stripMm);
      }
    }
    doc.save("nuigurumi-tshirt-pattern.pdf");
  }

  if (typeof window !== "undefined") window.NuiPdf = { downloadPdf, tileSvg, coverSvg, SCALE_STRIP_CM };
  if (typeof module !== "undefined" && module.exports) module.exports = { downloadPdf, tileSvg, coverSvg, scaleStripSvg, SCALE_STRIP_CM };
})();
