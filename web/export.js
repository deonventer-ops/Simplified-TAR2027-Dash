// Builds the Excel workbook and the printable PDF for a work list, from the rows on the page.
window.tarExport = (() => {
  const enc = new TextEncoder();
  const clean = (v) => String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '');
  const esc = (v) => clean(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const num = (d) => (Date.parse(d + ':00Z') - Date.UTC(1899, 11, 30)) / 864e5;
  const col = (i) => i < 26 ? String.fromCharCode(65 + i) : String.fromCharCode(64 + Math.floor(i / 26)) + String.fromCharCode(65 + i % 26);

  // ---- zip (stored, no compression) ----
  const table = Array.from({length: 256}, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = table[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  function zip(files) {
    const parts = [], central = []; let at = 0;
    const head = (sig, size) => { const v = new DataView(new ArrayBuffer(size)); v.setUint32(0, sig, true); return v; };
    files.forEach(([name, text]) => {
      const n = enc.encode(name), d = enc.encode(text), c = crc(d);
      const h = head(0x04034b50, 30); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(12, 33, true); h.setUint32(14, c, true); h.setUint32(18, d.length, true); h.setUint32(22, d.length, true); h.setUint16(26, n.length, true);
      const e = head(0x02014b50, 46); e.setUint16(4, 20, true); e.setUint16(6, 20, true); e.setUint16(8, 0x0800, true); e.setUint16(14, 33, true); e.setUint32(16, c, true); e.setUint32(20, d.length, true); e.setUint32(24, d.length, true); e.setUint16(28, n.length, true); e.setUint32(42, at, true);
      parts.push(new Uint8Array(h.buffer), n, d); central.push(new Uint8Array(e.buffer), n); at += 30 + n.length + d.length;
    });
    const size = central.reduce((t, x) => t + x.length, 0), end = head(0x06054b50, 22);
    end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, size, true); end.setUint32(16, at, true);
    return new Blob([...parts, ...central, new Uint8Array(end.buffer)]);
  }

  const groups = (rows) => { const g = new Map(); rows.forEach((r) => g.has(r.discipline) ? g.get(r.discipline).push(r) : g.set(r.discipline, [r])); return [...g]; };

  // ---- Excel: a Summary sheet, then one print-ready sheet per trade ----
  const COLS = [
    ['Activity ID', 17, (r) => r.id, 4], ['Activity', 46, (r) => r.activity, 4], ['Job / equipment', 36, (r) => r.job, 4], ['Unit', 15, (r) => r.unit, 4],
    ['Start', 13, (r) => num(r.start), 5], ['Forecast finish', 13, (r) => num(r.finish), 5], ['Late by (h)', 8, (r) => r.late_h, 7], ['% done', 7, (r) => r.pct / 100, 6], ['Labour h left', 8, (r) => r.hours_left, 7],
    ['Done', 7, () => null, 4], ['Remarks', 20, () => null, 4],
    ['Planned finish', 13, (r) => num(r.planned_finish), 5], ['Total float (h)', 9, (r) => r.float_h, 7], ['Work order', 13, (r) => r.work_order, 4], ['Phase', 17, (r) => r.phase, 4], ['Supervisor role in P6', 28, (r) => r.supervisor, 4]];
  const PRINT = 11, HEAD = 5;
  const cell = (ref, v, s, f) => v === null && !f ? `<c r="${ref}" s="${s}"/>` : f ? `<c r="${ref}" s="${s}"><f>${esc(f)}</f><v>${v}</v></c>` : typeof v === 'number' ? `<c r="${ref}" s="${s}"><v>${v}</v></c>` : `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
  const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  const page = (left) => `<pageMargins left="0.4" right="0.4" top="0.45" bottom="0.55" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/><headerFooter><oddFooter>&amp;L${esc(left.replace(/&/g, '&&'))}&amp;RPage &amp;P of &amp;N</oddFooter></headerFooter>`;

  function xlsx({title, period, selection, rows}) {
    const gs = groups(rows), files = [], names = ['Summary', ...gs.map(([g]) => g.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31))];
    const q = (n) => `'${n.replace(/'/g, "''")}'`;
    const sum = (rs, k) => rs.reduce((t, r) => t + r[k], 0), r2 = (x) => Math.round(x * 100) / 100;
    let s = `<row r="1" ht="24" customHeight="1">${cell('A1', 'TAR 2027: ' + title, 1)}</row><row r="2">${cell('A2', period, 2)}</row><row r="3">${cell('A3', selection, 2)}</row><row r="5" ht="20" customHeight="1">${['Trade', 'Activities', 'Labour hours left'].map((h, i) => cell(col(i) + 5, h, 3)).join('')}</row>`;
    gs.forEach(([g, rs], i) => { const n = 6 + i, last = HEAD + rs.length, a = q(names[i + 1]); s += `<row r="${n}">${cell('A' + n, g, 4)}${cell('B' + n, rs.length, 10, `COUNTA(${a}!A${HEAD + 1}:A${last})`)}${cell('C' + n, r2(sum(rs, 'hours_left')), 7, `SUM(${a}!I${HEAD + 1}:I${last})`)}</row>`; });
    const t = 6 + gs.length;
    s += `<row r="${t}">${cell('A' + t, 'Total', 8)}${cell('B' + t, rows.length, 9, `SUM(B6:B${t - 1})`)}${cell('C' + t, r2(sum(rows, 'hours_left')), 11, `SUM(C6:C${t - 1})`)}</row>`;
    s += `<row r="${t + 2}">${cell('A' + (t + 2), 'Planned dates come from the current P6 schedule. The export has no approved baseline, so work that slipped and was re-dated is not shown as late.', 2)}</row>`;
    files.push(`${X}<worksheet ${NS}><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView workbookViewId="0" showGridLines="0" tabSelected="1"/></sheetViews><cols><col min="1" max="1" width="34" customWidth="1"/><col min="2" max="3" width="20" customWidth="1"/></cols><sheetData>${s}</sheetData>${page('TAR 2027')}</worksheet>`);
    const defs = [];
    gs.forEach(([g, rs], i) => {
      let d = `<row r="1" ht="24" customHeight="1">${cell('A1', `${g}: ${title}`, 1)}</row><row r="2">${cell('A2', `${period}. ${selection}`, 2)}</row><row r="3" ht="24" customHeight="1">${cell('A3', 'Responsible person: ______________________________     Signature: ____________________     Date: ______________', 12)}</row>`;
      d += `<row r="${HEAD}" ht="30" customHeight="1">${COLS.map((c, j) => cell(col(j) + HEAD, c[0], 3)).join('')}</row>`;
      rs.forEach((r, k) => {
        const n = HEAD + 1 + k, lines = Math.max(1, Math.ceil(r.activity.length / 42), Math.ceil(r.job.length / 32));
        d += `<row r="${n}" ht="${lines * 13 + 4}" customHeight="1">${COLS.map((c, j) => cell(col(j) + n, c[2](r), c[3])).join('')}</row>`;
      });
      const last = HEAD + rs.length, all = `$A$${HEAD}:$${col(COLS.length - 1)}$${last}`, a = q(names[i + 1]);
      defs.push(`<definedName name="_xlnm._FilterDatabase" localSheetId="${i + 1}" hidden="1">${esc(a)}!${all}</definedName>`, `<definedName name="_xlnm.Print_Area" localSheetId="${i + 1}">${esc(a)}!$A$1:$${col(PRINT - 1)}$${last}</definedName>`, `<definedName name="_xlnm.Print_Titles" localSheetId="${i + 1}">${esc(a)}!$${HEAD}:$${HEAD}</definedName>`);
      files.push(`${X}<worksheet ${NS}><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="${HEAD}" topLeftCell="A${HEAD + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${COLS.map((c, j) => `<col min="${j + 1}" max="${j + 1}" width="${c[1]}" customWidth="1"/>`).join('')}</cols><sheetData>${d}</sheetData><autoFilter ref="${all.replace(/\$/g, '')}"/>${page(`${g}: ${title}`)}</worksheet>`);
    });
    const xf = (n, f, fill, b, al) => `<xf numFmtId="${n}" fontId="${f}" fillId="${fill}" borderId="${b}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">${al || '<alignment vertical="top"/>'}</xf>`;
    const wrap = '<alignment vertical="top" wrapText="1"/>', font = (sz, x) => `<font>${x}<sz val="${sz}"/>`;
    const styles = `${X}<styleSheet ${NS}><numFmts count="2"><numFmt numFmtId="164" formatCode="dd\\ mmm\\ hh:mm"/><numFmt numFmtId="165" formatCode="#,##0.0"/></numFmts><fonts count="5">${font(10, '')}<name val="Arial"/></font>${font(10, '<b/>')}<name val="Arial"/></font>${font(14, '<b/>')}<name val="Arial"/></font>${font(10, '<b/>')}<color rgb="FFFFFFFF"/><name val="Arial"/></font>${font(9, '')}<color rgb="FF595959"/><name val="Arial"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F3A5F"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>${['left', 'right', 'top', 'bottom'].map((x) => `<${x} style="thin"><color rgb="FFBFBFBF"/></${x}>`).join('')}<diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="13">${[xf(0, 0, 0, 0), xf(0, 2, 0, 0), xf(0, 4, 0, 0), xf(0, 3, 2, 1, '<alignment vertical="center" wrapText="1"/>'), xf(0, 0, 0, 1, wrap), xf(164, 0, 0, 1), xf(9, 0, 0, 1), xf(165, 0, 0, 1), xf(0, 1, 0, 1), xf(3, 1, 0, 1), xf(3, 0, 0, 1), xf(165, 1, 0, 1), xf(0, 1, 0, 0, '<alignment vertical="center"/>')].join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
    const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', P = 'http://schemas.openxmlformats.org/package/2006/relationships', CT = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
    return zip([
      ['[Content_Types].xml', `${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${CT}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${CT}.styles+xml"/>${files.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${CT}.worksheet+xml"/>`).join('')}</Types>`],
      ['_rels/.rels', `${X}<Relationships xmlns="${P}"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
      ['xl/workbook.xml', `${X}<workbook ${NS} xmlns:r="${R}"><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><definedNames>${defs.join('')}</definedNames></workbook>`],
      ['xl/_rels/workbook.xml.rels', `${X}<Relationships xmlns="${P}">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${names.length + 1}" Type="${R}/styles" Target="styles.xml"/></Relationships>`],
      ['xl/styles.xml', styles],
      ...files.map((f, i) => [`xl/worksheets/sheet${i + 1}.xml`, f])]);
  }

  // ---- PDF: A4 landscape, each trade starts on its own page ----
  const CP = {'€': 128, '‚': 130, '„': 132, '…': 133, '‘': 145, '’': 146, '“': 147, '”': 148, '•': 149, '–': 150, '—': 151, '™': 153};
  const bytes = (v) => [...clean(v).replace(/\s+/g, ' ')].map((c) => { const n = c.charCodeAt(0); const b = n < 127 || (n > 159 && n < 256) ? n : CP[c] || 63; return b === 40 || b === 41 || b === 92 ? '\\' + String.fromCharCode(b) : String.fromCharCode(b); }).join('');
  function pdf({title, period, selection, rows, late}) {
    const ctx = document.createElement('canvas').getContext('2d'), wide = (t, size, bold) => { ctx.font = `${bold ? 'bold ' : ''}100px Helvetica, Arial, "Liberation Sans", sans-serif`; return ctx.measureText(t).width * size / 100; };
    const W = 842, H = 595, M = 28, S = 7.5, L = 9.2;
    const when = (d) => new Date(d + ':00Z').toLocaleString('en-GB', {day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC', hour12: false}).replace(',', '');
    const n1 = (v) => (Math.round(v * 10) / 10).toLocaleString('en-US');
    const cols = [['Activity ID', 76, (r) => r.id], ['Activity', late ? 204 : 230, (r) => r.activity], ['Job / equipment', late ? 152 : 160, (r) => r.job], ['Unit', 64, (r) => r.unit], ['Start', 52, (r) => when(r.start)], ['Fcst finish', 52, (r) => when(r.finish)], ...(late ? [['Late (h)', 34, (r) => n1(r.late_h), 1]] : []), ['% done', 32, (r) => String(Math.round(r.pct)), 1], ['Hrs left', 34, (r) => n1(r.hours_left), 1], ['Done', 26, () => ''], ['Remarks', 60, () => '']];
    const cut = (t, w, bold) => {
      const out = []; let line = '';
      clean(t).split(/\s+/).forEach((word) => {
        while (wide(word, S, bold) > w) { let n = word.length - 1; while (n > 1 && wide(word.slice(0, n), S, bold) > w) n--; if (line) { out.push(line); line = ''; } out.push(word.slice(0, n)); word = word.slice(n); }
        const next = line ? line + ' ' + word : word;
        if (wide(next, S, bold) > w) { out.push(line); line = word; } else line = next;
      });
      out.push(line); return out;
    };
    const pages = [];
    groups(rows).forEach(([g, rs]) => {
      const own = []; let ops, y;
      const text = (t, x, yy, size, bold, color) => ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${color || '0 0 0'} rg ${x.toFixed(2)} ${yy.toFixed(2)} Td (${bytes(t)}) Tj ET`);
      const open = () => {
        ops = []; own.push(ops); y = H - M - 12;
        text(`${g}: ${title}`, M, y, 14, true); y -= 14; text(`${period}. ${selection}`, M, y, 8, false, '0.35 0.35 0.35'); y -= 18;
        text('Responsible person: ____________________________________    Signature: _________________________    Date: ________________', M, y, 9, true); y -= 10;
        ops.push(`0.12 0.23 0.37 rg ${M} ${(y - 14).toFixed(2)} ${W - 2 * M} 14 re f`);
        let x = M; cols.forEach(([h, w]) => { text(h, x + 3, y - 10, S, true, '1 1 1'); x += w; }); y -= 14;
      };
      open();
      rs.forEach((r) => {
        const cells = cols.map(([, w, f]) => cut(f(r), w - 6)), h = Math.max(...cells.map((c) => c.length)) * L + 5;
        if (y - h < M + 14) open();
        let x = M;
        cols.forEach(([name, w, , right], i) => {
          cells[i].forEach((t, k) => { if (t) text(t, right ? x + w - 3 - wide(t, S) : x + 3, y - 9 - k * L, S); });
          if (name === 'Done') ops.push(`0.4 0.4 0.4 RG 0.7 w ${(x + 8).toFixed(2)} ${(y - 11.5).toFixed(2)} 8 8 re S`);
          x += w;
        });
        y -= h; ops.push(`0.8 0.8 0.8 RG 0.5 w ${M} ${y.toFixed(2)} m ${W - M} ${y.toFixed(2)} l S`);
      });
      own.forEach((o, i) => { ops = o; text(`TAR 2027. ${g}`, M, M - 6, 7.5, false, '0.35 0.35 0.35'); const p = `Page ${i + 1} of ${own.length}`; text(p, W - M - wide(p, 7.5), M - 6, 7.5, false, '0.35 0.35 0.35'); });
      pages.push(...own);
    });
    const obj = [], kids = pages.map((_, i) => `${5 + i * 2} 0 R`).join(' ');
    obj.push('<</Type/Catalog/Pages 2 0 R>>', `<</Type/Pages/Kids[${kids}]/Count ${pages.length}>>`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>', '<</Type/Font/Subtype/Type1/BaseFont/Helvetica-Bold/Encoding/WinAnsiEncoding>>');
    pages.forEach((o, i) => { const c = o.join('\n'); obj.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${W} ${H}]/Resources<</Font<</F1 3 0 R/F2 4 0 R>>>>/Contents ${6 + i * 2} 0 R>>`, `<</Length ${c.length}>>\nstream\n${c}\nendstream`); });
    const parts = ['%PDF-1.4\n']; let at = parts[0].length; const xref = [];
    obj.forEach((o, i) => { const p = `${i + 1} 0 obj\n${o}\nendobj\n`; xref.push(String(at).padStart(10, '0') + ' 00000 n \n'); parts.push(p); at += p.length; });
    parts.push(`xref\n0 ${obj.length + 1}\n0000000000 65535 f \n${xref.join('')}trailer\n<</Size ${obj.length + 1}/Root 1 0 R>>\nstartxref\n${at}\n%%EOF`);
    const all = parts.join(''), out = new Uint8Array(all.length);
    for (let i = 0; i < all.length; i++) out[i] = all.charCodeAt(i);
    return new Blob([out]);
  }
  return {xlsx, pdf};
})();
