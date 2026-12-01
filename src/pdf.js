/**
 * 実寸PDF（A4分割）出力。jsPDF（CDN）をラスタ経由で使う。
 * 大きいパーツは重なり（10mm）付きでタイル分割し、＋マークとページ番号を付ける。
 */
"use strict";
(function () {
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

  function coverSvg(r) {
    const lines = [
      `出来上がり胴回り ${fmt(r.Be)}cm ／ 着丈 ${fmt(r.inputs.L)}cm ／ 袖丈 ${fmt(r.inputs.SL)}cm`,
      `ゆとり ${fmt(r.inputs.ease, 0)}% ／ ${r.inputs.sa > 0 ? `縫い代 ${fmt(r.inputs.sa)}cm付き` : "縫い代なし"}`,
      "身頃（前・後 同形）2枚 ・ 袖2枚（左右反転）",
      "袖ぐりは身体の中心側へ凹んだカーブです。",
      "",
      "印刷は「実際のサイズ／100％」で。",
      "まず下の 5cm チェックを定規で測ってください。",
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
    s += `<rect x="0.6" y="15.2" width="5" height="1" fill="none" stroke="#2b2b2b" stroke-width="0.06"/>`;
    s += `<text x="6" y="15.85" font-size="0.68" fill="#2b2b2b">← この四角の横幅が 5cm なら正しい縮尺です</text>`;
    return s + "</svg>";
  }

  function tileSvg(p, pieceGroup, vx, vy, vw, vh, label) {
    let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${(vw * 10).toFixed(1)}mm" height="${(vh * 10).toFixed(1)}mm" viewBox="${vx.toFixed(2)} ${vy.toFixed(2)} ${vw.toFixed(2)} ${vh.toFixed(2)}" font-family="sans-serif">`;
    s += `<rect x="${vx.toFixed(2)}" y="${vy.toFixed(2)}" width="${vw.toFixed(2)}" height="${vh.toFixed(2)}" fill="#ffffff"/>`;
    s += pieceGroup(p);
    for (const x of [vx + 0.7, vx + vw - 0.7]) for (const y of [vy + 0.7, vy + vh - 0.7]) {
      s += `<path d="M${(x - 0.35).toFixed(2)},${y.toFixed(2)} H${(x + 0.35).toFixed(2)} M${x.toFixed(2)},${(y - 0.35).toFixed(2)} V${(y + 0.35).toFixed(2)}" stroke="#2e5e4e" stroke-width="0.06" fill="none"/>`;
    }
    s += `<text x="${(vx + 0.35).toFixed(2)}" y="${(vy + 0.62).toFixed(2)}" font-size="0.58" font-weight="700" fill="#2b2b2b" style="paint-order:stroke" stroke="#ffffff" stroke-width="0.14">${esc(label)}</text>`;
    return s + "</svg>";
  }

  async function downloadPdf(r, pieceGroup) {
    if (!window.jspdf || !window.jspdf.jsPDF) throw new Error("jsPDF not loaded");
    const doc = new window.jspdf.jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
    const margin = 10, printW = 190, printH = 277, overlap = 10;
    doc.addImage(await svgToPng(coverSvg(r), 190, 250), "PNG", margin, margin, 190, 250);
    for (const p of r.pieces) {
      const wMm = p.bb.w * 10, hMm = p.bb.h * 10;
      const stepX = printW - overlap, stepY = printH - overlap;
      let cols = Math.max(1, Math.ceil((wMm - overlap) / stepX));
      let rows = Math.max(1, Math.ceil((hMm - overlap) / stepY));
      if (wMm <= printW && hMm <= printH) { cols = 1; rows = 1; }
      for (let ry = 0; ry < rows; ry++) for (let cx = 0; cx < cols; cx++) {
        const offX = cols === 1 ? 0 : cx * stepX, offY = rows === 1 ? 0 : ry * stepY;
        const tileW = Math.min(printW, wMm - offX), tileH = Math.min(printH, hMm - offY);
        if (tileW <= 0 || tileH <= 0) continue;
        const label = `${p.name}（${p.count}）` + (cols * rows > 1 ? ` ― ${ry + 1}行目・${cx + 1}列目 / 全${cols * rows}枚` : "");
        const png = await svgToPng(tileSvg(p, pieceGroup, p.bb.x0 + offX / 10, p.bb.y0 + offY / 10, tileW / 10, tileH / 10, label), tileW, tileH);
        doc.addPage();
        doc.addImage(png, "PNG", margin, margin, tileW, tileH);
      }
    }
    doc.save("nuigurumi-tshirt-pattern.pdf");
  }

  window.NuiPdf = { downloadPdf };
})();
