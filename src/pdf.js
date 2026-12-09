/**
 * 実寸PDF（A4）出力。jsPDF（CDN）をラスタ経由で使う。
 * パーツはA4の印刷範囲に収まる限り、複数パーツを1ページに詰めて
 * ページ数を少なくする。1ページに入りきらない大きいパーツだけ、
 * 重なり（10mm）付きでタイル分割し、＋マークとページ番号を付ける。
 * ページ見出しは型紙エリアの外（上部のヘッダー帯）に置き、
 * 型紙に文字がかぶらないようにする。
 *
 * スケールの目安:
 * - 型紙の全ページ下部にスケール帯を入れ、5cmチェックと10cm定規で
 *   そのページ単体でも印刷縮尺を確認できるようにする
 * （表紙・説明ページは付けない。1ページ目から型紙）
 */
"use strict";
(function () {
  const SCALE_STRIP_CM = 1.6; // 型紙ページ下部のスケール帯の高さ
  const HEADER_CM = 1.2;      // 型紙ページ上部の見出し帯の高さ（型紙エリアの外）
  const PAGE_W_CM = 19;       // A4印刷範囲の幅（マージン10mm）
  const PAGE_H_CM = 27.7;     // A4印刷範囲の高さ
  const AREA_H_CM = PAGE_H_CM - HEADER_CM - SCALE_STRIP_CM; // 型紙エリアの高さ = 24.9

  /**
   * パーツをA4ページに詰める配置計算（棚詰め: 高い順に左から並べ、
   * 入らなければ下の棚、それも入らなければ次のページ）。
   * 1ページに丸ごと入らないパーツは big に分ける（タイル分割行き）。
   * 戻り値: { pages: [[{p, x, y}...]...], big: [p...] }  x,y は型紙エリア内の左上（cm）
   */
  function packPieces(pieces, areaW = PAGE_W_CM, areaH = AREA_H_CM, gap = 0.6) {
    const packWith = (rotateLong) => {
      const fits = [], big = [];
      for (const p of pieces) {
        const unrot = p.bb.w <= areaW && p.bb.h <= areaH;
        const rot = p.bb.h <= areaW && p.bb.w <= areaH;
        // rotateLong のときは全パーツを90°回転して詰めてみる（細長いパーツの
        // 長い辺がA4の縦方向に平行になる。2026-12-09 ユーザー希望）
        if (rotateLong && rot) fits.push({ p, rot: true });
        else if (unrot) fits.push({ p, rot: false });
        // そのままでは入らないが90°回転すれば入るパーツは、回転して入れる
        else if (rot) fits.push({ p, rot: true });
        else big.push(p);
      }
      const dims = (f) => f.rot ? { w: f.p.bb.h, h: f.p.bb.w } : { w: f.p.bb.w, h: f.p.bb.h };
      const sorted = [...fits].sort((a, b) => dims(b).h - dims(a).h);
      const pages = [];
      let page = [], x = 0, y = 0, shelfH = 0;
      for (const f of sorted) {
        const { w, h } = dims(f);
        if (x > 0 && x + w > areaW + 1e-9) { y += shelfH + gap; x = 0; shelfH = 0; }
        if (y + h > areaH + 1e-9) { pages.push(page); page = []; x = 0; y = 0; shelfH = 0; }
        page.push({ p: f.p, x, y, rot: f.rot });
        x += w + gap;
        shelfH = Math.max(shelfH, h);
      }
      if (page.length) pages.push(page);
      return { pages, big };
    };
    const a = packWith(false);
    const b = packWith(true);
    // ページ数が少ない方を採用する（同数なら従来どおり横置き優先）
    return b.pages.length < a.pages.length ? b : a;
  }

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

  function tileSvg(p, pieceGroup, vx, vy, vw, vh, label) {
    const th = vh + HEADER_CM + SCALE_STRIP_CM; // 見出し帯＋型紙＋スケール帯
    const top = vy - HEADER_CM; // 見出し帯はタイル領域の外（上）に取る
    let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${(vw * 10).toFixed(1)}mm" height="${(th * 10).toFixed(1)}mm" viewBox="${vx.toFixed(2)} ${top.toFixed(2)} ${vw.toFixed(2)} ${th.toFixed(2)}" font-family="sans-serif">`;
    s += `<rect x="${vx.toFixed(2)}" y="${top.toFixed(2)}" width="${vw.toFixed(2)}" height="${th.toFixed(2)}" fill="#ffffff"/>`;
    s += pieceGroup(p);
    // 見出し帯に型紙がはみ出して見えないよう白で覆ってから見出しを書く（文字かぶり防止）
    s += `<rect x="${vx.toFixed(2)}" y="${top.toFixed(2)}" width="${vw.toFixed(2)}" height="${HEADER_CM}" fill="#ffffff"/>`;
    s += `<text x="${(vx + 0.35).toFixed(2)}" y="${(top + 0.82).toFixed(2)}" font-size="0.58" font-weight="700" fill="#2b2b2b">${esc(label)}</text>`;
    for (const x of [vx + 0.7, vx + vw - 0.7]) for (const y of [vy + 0.7, vy + vh - 0.7]) {
      s += `<path d="M${(x - 0.35).toFixed(2)},${y.toFixed(2)} H${(x + 0.35).toFixed(2)} M${x.toFixed(2)},${(y - 0.35).toFixed(2)} V${(y + 0.35).toFixed(2)}" stroke="#2e5e4e" stroke-width="0.06" fill="none"/>`;
    }
    s += scaleStripSvg(vx, vy + vh, vw);
    return s + "</svg>";
  }

  /** 詰めた1ページ分のSVG（見出し帯＋型紙エリア＋スケール帯 = A4印刷範囲いっぱい） */
  function pageSvg(placements, pieceGroup, label) {
    const totalH = PAGE_H_CM;
    let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${(PAGE_W_CM * 10).toFixed(1)}mm" height="${(totalH * 10).toFixed(1)}mm" viewBox="0 0 ${PAGE_W_CM} ${totalH}" font-family="sans-serif">`;
    s += `<rect x="0" y="0" width="${PAGE_W_CM}" height="${totalH}" fill="#ffffff"/>`;
    s += `<text x="0.35" y="0.82" font-size="0.58" font-weight="700" fill="#2b2b2b">${esc(label)}</text>`;
    for (const pl of placements) {
      if (pl.rot) {
        // 90°回転して置く: 回転 (x, y) → (y, −x) のあと、回転後の左上が
        // (pl.x, HEADER_CM + pl.y) に来るよう平行移動する
        s += `<g transform="translate(${(pl.x - pl.p.bb.y0).toFixed(2)},${(HEADER_CM + pl.y + pl.p.bb.x1).toFixed(2)}) rotate(-90)">${pieceGroup(pl.p)}</g>`;
      } else {
        s += `<g transform="translate(${(pl.x - pl.p.bb.x0).toFixed(2)},${(HEADER_CM + pl.y - pl.p.bb.y0).toFixed(2)})">${pieceGroup(pl.p)}</g>`;
      }
    }
    s += scaleStripSvg(0, HEADER_CM + AREA_H_CM, PAGE_W_CM);
    return s + "</svg>";
  }

  async function downloadPdf(r, pieceGroup) {
    if (typeof window === "undefined" || !window.jspdf || !window.jspdf.jsPDF) throw new Error("jsPDF not loaded");
    const doc = new window.jspdf.jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
    const margin = 10, printW = PAGE_W_CM * 10, printH = PAGE_H_CM * 10, overlap = 10;
    const headerMm = HEADER_CM * 10, stripMm = SCALE_STRIP_CM * 10;
    const areaH = AREA_H_CM * 10; // 型紙エリアの高さ（見出し帯とスケール帯を除く）
    // 表紙は付けず、1ページ目から型紙。収まるパーツはページに詰め、
    // 入りきらないパーツだけタイル分割する
    let firstPage = true;
    const putPage = (png, w, h) => {
      if (!firstPage) doc.addPage();
      firstPage = false;
      doc.addImage(png, "PNG", margin, margin, w, h);
    };
    const { pages, big } = packPieces(r.pieces);
    for (let i = 0; i < pages.length; i++) {
      const names = pages[i].map((pl) => `${pl.p.name}（${pl.p.count}）`).join(" ・ ");
      const label = `型紙 ${i + 1}ページ目： ${names}`;
      const png = await svgToPng(pageSvg(pages[i], pieceGroup, label), printW, printH);
      putPage(png, printW, printH);
    }
    for (const p of big) {
      const wMm = p.bb.w * 10, hMm = p.bb.h * 10;
      const stepX = printW - overlap, stepY = areaH - overlap;
      const cols = Math.max(1, Math.ceil((wMm - overlap) / stepX));
      const rows = Math.max(1, Math.ceil((hMm - overlap) / stepY));
      for (let ry = 0; ry < rows; ry++) for (let cx = 0; cx < cols; cx++) {
        const offX = cx * stepX, offY = ry * stepY;
        const tileW = Math.min(printW, wMm - offX), tileH = Math.min(areaH, hMm - offY);
        if (tileW <= 0 || tileH <= 0) continue;
        const label = `${p.name}（${p.count}） ― ${ry + 1}行目・${cx + 1}列目 / 全${cols * rows}枚`;
        const png = await svgToPng(tileSvg(p, pieceGroup, p.bb.x0 + offX / 10, p.bb.y0 + offY / 10, tileW / 10, tileH / 10, label), tileW, tileH + headerMm + stripMm);
        putPage(png, tileW, tileH + headerMm + stripMm);
      }
    }
    doc.save("nui-patterner.pdf");
  }

  if (typeof window !== "undefined") window.NuiPdf = { downloadPdf, tileSvg, pageSvg, packPieces, SCALE_STRIP_CM, HEADER_CM, AREA_H_CM, PAGE_W_CM, PAGE_H_CM };
  if (typeof module !== "undefined" && module.exports) module.exports = { downloadPdf, tileSvg, pageSvg, packPieces, scaleStripSvg, SCALE_STRIP_CM, HEADER_CM, AREA_H_CM, PAGE_W_CM, PAGE_H_CM };
})();
