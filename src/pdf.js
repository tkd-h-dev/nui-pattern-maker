/**
 * 実寸PDF（A4）出力。jsPDF（CDN）をラスタ経由で使う。
 * パーツはA4の印刷範囲に収まる限り、複数パーツを1ページに詰めて
 * ページ数を少なくする。1ページに入りきらない大きいパーツだけ、
 * 重なり（10mm）付きでタイル分割し、＋マークとページ番号を付ける。
 * ページ見出しは型紙エリアの外（上部のヘッダー帯）に置き、
 * 型紙に文字がかぶらないようにする。
 *
 * スケールの目安:
 * - 表紙に 5cm チェック（四角）を入れる
 * - 型紙の全ページ下部にもスケール帯を入れ、5cmチェックと10cm定規で
 *   そのページ単体でも印刷縮尺を確認できるようにする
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
    const fits = [], big = [];
    for (const p of pieces) ((p.bb.w <= areaW && p.bb.h <= areaH) ? fits : big).push(p);
    const sorted = [...fits].sort((a, b) => b.bb.h - a.bb.h);
    const pages = [];
    let page = [], x = 0, y = 0, shelfH = 0;
    for (const p of sorted) {
      if (x > 0 && x + p.bb.w > areaW + 1e-9) { y += shelfH + gap; x = 0; shelfH = 0; }
      if (y + p.bb.h > areaH + 1e-9) { pages.push(page); page = []; x = 0; y = 0; shelfH = 0; }
      page.push({ p, x, y });
      x += p.bb.w + gap;
      shelfH = Math.max(shelfH, p.bb.h);
    }
    if (page.length) pages.push(page);
    return { pages, big };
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

  function coverSvg(r) {
    const lines = [
      `出来上がり胴回り ${fmt(r.Be)}cm ／ 着丈 ${fmt(r.inputs.L)}cm ／ 袖丈 ${fmt(r.inputs.SL)}cm`,
      `ゆとり ${fmt(r.inputs.ease, 0)}% ／ ${r.inputs.sa > 0 ? `縫い代 ${fmt(r.inputs.sa)}cm付き` : "縫い代なし"}`,
      "身頃（前）1枚 ・ 後身頃（左・右）各1枚 ・ 袖（ラグラン）2枚" + (r.garment === "gather" ? " ・ スカート（ギャザー）1枚" : r.garment === "circle" ? " ・ スカート（サーキュラー）前1枚・後（左・右）各1枚" : ""),
      "ラグラン袖です。肩の縫い目はなく、首ぐりの端から脇への斜めの線（ラグラン線）で袖とつながります。",
      "後身頃は背中の真ん中で重ねてマジックテープで留めます（重なり代あり。破線が本当の中心線です）。",
      ...(r.garment === "gather" ? ["ワンピース: 着丈の位置がウエストです。スカートの上辺をギャザーで寄せて身頃の裾（ウエスト）に縫い付けます。", "スカートの両端が背中の開きです。破線が重なり代フラップの始まりで、身頃の背中と続けてテープで留めます。"] : []),
      ...(r.garment === "circle" ? ["ワンピース: 着丈の位置がウエストです。スカートの内円を身頃の裾（ウエスト）に縫い付けます。", "背中の開き（スリット）から着せて、開きの端を身頃の背中と合わせて留めます。"] : []),
      "",
      "印刷は「実際のサイズ／100％」で。",
      "まず下の 5cm チェックを定規で測ってください。",
      "型紙の各ページ下部にも 5cmチェック（広いページには定規も）が付いています。",
      "次のページから型紙です。パーツはなるべく少ないページに詰めてあります。",
      "入りきらない大きいパーツだけ複数ページに分かれます（＋マークとページ番号を合わせて貼ってください）。",
      "実線＝裁ち切り線、赤い破線＝仕上がり線、●＝合印です。",
      "縫い合わせる線は色で対応しています。同じ色の線同士を縫ってください（対応は下の凡例）。",
    ];
    let t = "";
    const dy = lines.length > 13 ? 0.85 : 0.95; // ワンピース時は説明が増えるので行間を詰める
    lines.forEach((ln, i) => { t += `<text x="0.6" y="${(3.6 + i * dy).toFixed(2)}" font-size="0.72" fill="#243129">${esc(ln)}</text>`; });
    let s = `<svg xmlns="http://www.w3.org/2000/svg" width="190mm" height="250mm" viewBox="0 0 19 25" font-family="sans-serif">`;
    s += `<rect x="0" y="0" width="19" height="25" fill="#ffffff"/>`;
    s += `<text x="0.6" y="1.6" font-size="1.05" font-weight="700" fill="#2b2b2b">ぬいぐるみ用${r.garment === "tshirt" ? "Tシャツ" : "ワンピース"} 型紙（実寸・A4）</text>`;
    s += `<text x="0.6" y="2.55" font-size="0.72" fill="#5b6c61">1ページ目：説明と縮尺チェック</text>` + t;
    s += `<rect x="0.6" y="16.1" width="5" height="1" fill="none" stroke="#2b2b2b" stroke-width="0.06"/>`;
    s += `<text x="6" y="16.75" font-size="0.68" fill="#2b2b2b">← この四角の横幅が 5cm なら正しい縮尺です</text>`;
    // 縫い合わせの色対応（凡例）
    s += `<text x="0.6" y="18.6" font-size="0.72" font-weight="700" fill="#2b2b2b">縫い合わせの色対応</text>`;
    Object.values(r.seamTypes || {}).forEach((t, i) => {
      const y = 19.5 + i * 0.85;
      s += `<line x1="0.6" y1="${(y - 0.18).toFixed(2)}" x2="2.3" y2="${(y - 0.18).toFixed(2)}" stroke="${t.color}" stroke-width="0.14"/>`;
      s += `<text x="2.6" y="${y.toFixed(2)}" font-size="0.66" fill="#243129">${esc(t.label)}</text>`;
    });
    return s + "</svg>";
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
      s += `<g transform="translate(${(pl.x - pl.p.bb.x0).toFixed(2)},${(HEADER_CM + pl.y - pl.p.bb.y0).toFixed(2)})">${pieceGroup(pl.p)}</g>`;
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
    doc.addImage(await svgToPng(coverSvg(r), 190, 250), "PNG", margin, margin, 190, 250);
    // 収まるパーツはページに詰める。入りきらないパーツだけタイル分割する
    const { pages, big } = packPieces(r.pieces);
    const totalPages = pages.length + big.length; // タイル分割のパーツは最低1ページとして概算表示
    for (let i = 0; i < pages.length; i++) {
      const names = pages[i].map((pl) => `${pl.p.name}（${pl.p.count}）`).join(" ・ ");
      const label = `型紙 ${i + 1}ページ目： ${names}`;
      const png = await svgToPng(pageSvg(pages[i], pieceGroup, label), printW, printH);
      doc.addPage();
      doc.addImage(png, "PNG", margin, margin, printW, printH);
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
        doc.addPage();
        doc.addImage(png, "PNG", margin, margin, tileW, tileH + headerMm + stripMm);
      }
    }
    doc.save("nuigurumi-tshirt-pattern.pdf");
  }

  if (typeof window !== "undefined") window.NuiPdf = { downloadPdf, tileSvg, coverSvg, pageSvg, packPieces, SCALE_STRIP_CM, HEADER_CM, AREA_H_CM, PAGE_W_CM, PAGE_H_CM };
  if (typeof module !== "undefined" && module.exports) module.exports = { downloadPdf, tileSvg, coverSvg, pageSvg, packPieces, scaleStripSvg, SCALE_STRIP_CM, HEADER_CM, AREA_H_CM, PAGE_W_CM, PAGE_H_CM };
})();
