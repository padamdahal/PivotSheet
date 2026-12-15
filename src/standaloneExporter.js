function safeJsonForScriptTag(data) {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Generates a complete, self-contained single-file HTML+CSS+Vanilla JS pivot
 * workbook containing the loaded dataset snapshot, active pivot layout,
 * URL fetcher, drag-and-drop builder, collapsible subtotals, and SVG chart.
 */
export function generateStandalonePivotHtml(dataset, config, chartState) {
  const embeddedRows = dataset.rows.slice(0, 5000);
  const initialState = {
    sourceUrl: dataset.sourceUrl || '',
    sourceName: dataset.sourceName || 'PivotSheet Export',
    rows: embeddedRows,
    config,
    chartType: chartState?.chartType || 'bar',
  };

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>PivotSheet Export — ${escapeHtml(dataset.sourceName || 'Pivot Workspace')}</title>
  <style>
    :root {
      --bg: #F8FAFC;
      --surface: #FFFFFF;
      --surface-alt: #F1F5F9;
      --border: #E2E8F0;
      --text: #0F172A;
      --muted: #475569;
      --accent: #15803D;
      --accent-soft: #DCFCE7;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      font-size: 13px;
    }
    header {
      height: 54px;
      background: var(--surface);
      border-bottom: 1px solid var(--border);
      padding: 0 20px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
    }
    .brand { font-weight: 700; font-size: 16px; letter-spacing: -0.02em; }
    .toolbar {
      background: var(--surface);
      border-bottom: 1px solid var(--border);
      padding: 10px 20px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }
    input[type="text"], input[type="url"], select {
      height: 36px;
      padding: 0 10px;
      border: 1px solid var(--border);
      border-radius: 6px;
      font-size: 13px;
      background: #fff;
      color: var(--text);
    }
    button {
      height: 36px;
      padding: 0 12px;
      border: 1px solid var(--border);
      border-radius: 6px;
      background: var(--surface);
      color: var(--text);
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    button:hover { background: var(--surface-alt); }
    button.primary {
      background: var(--accent);
      color: #fff;
      border-color: var(--accent);
    }
    button.primary:hover { opacity: 0.92; }
    .workspace {
      display: grid;
      grid-template-columns: 1fr 296px;
      min-height: calc(100vh - 112px);
    }
    @media (max-width: 960px) {
      .workspace { grid-template-columns: 1fr; }
    }
    .main-pane {
      padding: 16px 20px;
      overflow: auto;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .sidebar {
      background: var(--surface);
      border-left: 1px solid var(--border);
      padding: 14px;
      display: flex;
      flex-direction: column;
      gap: 12px;
      overflow-y: auto;
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 6px;
      overflow: hidden;
    }
    .zone-box {
      border: 1px dashed #CBD5E1;
      border-radius: 6px;
      padding: 8px;
      min-height: 54px;
      background: #F8FAFC;
    }
    .zone-title {
      font-size: 11px;
      font-weight: 700;
      color: var(--muted);
      margin-bottom: 6px;
      display: flex;
      justify-content: space-between;
    }
    .chip {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      background: #fff;
      border: 1px solid var(--border);
      border-radius: 5px;
      padding: 4px 8px;
      margin-bottom: 4px;
      font-size: 12px;
      cursor: grab;
    }
    .chip button {
      height: 22px;
      padding: 0 6px;
      font-size: 11px;
      border: none;
      background: transparent;
      color: var(--muted);
    }
    .chip button:hover { color: #DC2626; background: #FEF2F2; }
    .fields-list {
      max-height: 190px;
      overflow-y: auto;
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 4px;
    }
    .field-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 5px 8px;
      border-radius: 4px;
      cursor: grab;
      font-size: 12px;
    }
    .field-row:hover { background: var(--surface-alt); }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 12px;
    }
    th, td {
      border-bottom: 1px solid var(--border);
      border-right: 1px solid var(--border);
      padding: 7px 10px;
      white-space: nowrap;
    }
    th {
      background: var(--surface-alt);
      font-weight: 600;
      text-align: left;
      position: sticky;
      top: 0;
      z-index: 2;
    }
    th.num, td.num {
      text-align: right;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-variant-numeric: tabular-nums;
    }
    tr.subtotal td { background: #F8FAFC; font-weight: 600; }
    tr.grandtotal td { background: #F1F5F9; font-weight: 700; border-top: 2px solid #CBD5E1; }
    .toggle-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 20px;
      height: 20px;
      padding: 0;
      margin-right: 6px;
      border-radius: 4px;
      font-size: 10px;
    }
    .status-msg { font-size: 12px; color: var(--muted); }
    .error-banner {
      background: #FEF2F2;
      border: 1px solid #FECACA;
      color: #991B1B;
      padding: 8px 12px;
      border-radius: 6px;
      font-size: 12px;
      display: none;
    }
    .chart-wrap { padding: 14px; }
  </style>
</head>
<body>
  <header>
    <div class="brand">PivotSheet Standalone</div>
    <div class="status-msg" id="datasetMeta"></div>
    <div style="display:flex;gap:8px;">
      <button id="exportCsvBtn">Download CSV</button>
    </div>
  </header>

  <div class="toolbar">
    <input id="urlInput" type="url" style="flex:1;min-width:240px;" placeholder="https://... (CORS-enabled JSON or CSV URL)" />
    <button class="primary" id="fetchUrlBtn">Fetch URL</button>
    <label style="display:inline-flex;align-items:center;gap:6px;">
      <input id="fileInput" type="file" accept=".csv,.json" style="display:none;" />
      <button type="button" onclick="document.getElementById('fileInput').click()">Open File</button>
    </label>
    <input id="searchInput" type="text" placeholder="Search records..." style="width:180px;" />
    <select id="chartTypeSelect">
      <option value="bar">Grouped Bar Chart</option>
      <option value="stackedBar">Stacked Bar Chart</option>
      <option value="line">Line Chart</option>
    </select>
    <button id="expandAllBtn">Expand All</button>
    <button id="collapseAllBtn">Collapse All</button>
  </div>

  <div class="workspace">
    <div class="main-pane">
      <div id="errorBanner" class="error-banner"></div>
      <div class="card chart-wrap">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
          <strong style="font-size:13px;">Pivot Visualization</strong>
          <span class="status-msg" id="chartSubtitle"></span>
        </div>
        <div id="chartContainer" style="width:100%;height:260px;"></div>
      </div>
      <div class="card" style="overflow:auto;max-height:580px;">
        <table id="pivotTable"></table>
      </div>
    </div>

    <aside class="sidebar">
      <div>
        <div class="zone-title"><span>Available Fields</span><span id="fieldCount"></span></div>
        <div class="fields-list" id="fieldsList"></div>
      </div>
      <div class="zone-box" data-zone="filters">
        <div class="zone-title"><span>Filters</span></div>
        <div id="zoneFilters"></div>
      </div>
      <div class="zone-box" data-zone="columns">
        <div class="zone-title"><span>Columns</span></div>
        <div id="zoneColumns"></div>
      </div>
      <div class="zone-box" data-zone="rows">
        <div class="zone-title"><span>Rows</span></div>
        <div id="zoneRows"></div>
      </div>
      <div class="zone-box" data-zone="values">
        <div class="zone-title"><span>Values</span></div>
        <div id="zoneValues"></div>
      </div>
    </aside>
  </div>

  <script>
    const INITIAL_STATE = ${safeJsonForScriptTag(initialState)};
    let rowsData = INITIAL_STATE.rows || [];
    let config = JSON.parse(JSON.stringify(INITIAL_STATE.config || {
      filters: [], columns: [], rows: [], values: [],
      showRowSubtotals: true, expandedRowKeys: []
    }));
    let expandedRows = new Set(config.expandedRowKeys || []);
    let globalSearch = '';
    let chartType = INITIAL_STATE.chartType || 'bar';
    let dragPayload = null;

    document.getElementById('urlInput').value = INITIAL_STATE.sourceUrl || '';
    document.getElementById('chartTypeSelect').value = chartType;

    function showError(msg) {
      const el = document.getElementById('errorBanner');
      if (!msg) { el.style.display = 'none'; return; }
      el.textContent = msg;
      el.style.display = 'block';
    }

    function escapeHtml(s) {
      return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    function parseNum(v) {
      if (typeof v === 'number') return Number.isFinite(v) ? v : null;
      if (typeof v !== 'string') return null;
      const c = v.trim().replace(/^[$€£¥]\\s*/, '').replace(/,/g, '').replace(/%$/, '');
      if (!/^[-+]?\\d*\\.?\\d+$/.test(c)) return null;
      const n = Number(c);
      return Number.isFinite(n) ? n : null;
    }

    function parseCsv(text) {
      const lines = text.replace(/^\\uFEFF/, '').split(/\\r?\\n/).filter(l => l.trim().length > 0);
      if (lines.length < 2) return [];
      const splitLine = (line) => {
        const res = []; let cur = ''; let inQ = false;
        for (let i = 0; i < line.length; i++) {
          const ch = line[i];
          if (ch === '"') { inQ = !inQ; }
          else if (ch === ',' && !inQ) { res.push(cur.trim()); cur = ''; }
          else { cur += ch; }
        }
        res.push(cur.trim());
        return res;
      };
      const headers = splitLine(lines[0]);
      return lines.slice(1).map(l => {
        const cols = splitLine(l);
        const obj = {};
        headers.forEach((h, idx) => {
          const raw = cols[idx] ?? '';
          const n = parseNum(raw);
          obj[h] = n !== null ? n : raw;
        });
        return obj;
      });
    }

    function extractJsonRows(json) {
      if (Array.isArray(json)) return json;
      if (json && typeof json === 'object') {
        for (const k of Object.keys(json)) {
          if (Array.isArray(json[k])) return json[k];
        }
      }
      return [];
    }

    function getFields() {
      const keys = new Set();
      rowsData.slice(0, 100).forEach(r => Object.keys(r).forEach(k => keys.add(k)));
      return Array.from(keys);
    }

    function computeAgg(indices, vf) {
      if (!indices.length) return null;
      if (vf.field === '__records__' || vf.aggregation === 'count') return indices.length;
      if (vf.aggregation === 'distinct') {
        return new Set(indices.map(i => String(rowsData[i][vf.field] ?? ''))).size;
      }
      let sum = 0, cnt = 0, min = Infinity, max = -Infinity;
      for (const i of indices) {
        const n = parseNum(rowsData[i][vf.field]);
        if (n !== null) {
          sum += n; cnt++;
          if (n < min) min = n;
          if (n > max) max = n;
        }
      }
      if (!cnt) return null;
      if (vf.aggregation === 'avg') return sum / cnt;
      if (vf.aggregation === 'min') return min;
      if (vf.aggregation === 'max') return max;
      return sum;
    }

    function fmtNum(val) {
      if (val === null || !Number.isFinite(val)) return '—';
      const isInt = Math.abs(val - Math.round(val)) < 1e-6;
      return val.toLocaleString(undefined, {
        minimumFractionDigits: isInt ? 0 : 2,
        maximumFractionDigits: isInt ? 0 : 2
      });
    }

    function buildTree(indices, fields, level = 0, parentKey = '') {
      if (level >= fields.length || !indices.length) return [];
      const f = fields[level];
      const map = new Map();
      indices.forEach(i => {
        const lbl = String(rowsData[i][f] ?? '(Blank)');
        if (!map.has(lbl)) map.set(lbl, []);
        map.get(lbl).push(i);
      });
      return Array.from(map.keys()).sort().map(lbl => {
        const key = parentKey ? parentKey + '|||' + f + '=' + lbl : f + '=' + lbl;
        const grp = map.get(lbl);
        const hasChildren = level + 1 < fields.length;
        const isExpanded = hasChildren && expandedRows.has(key);
        return {
          key, label: lbl, level, hasChildren, isExpanded, rowIndices: grp,
          children: hasChildren ? buildTree(grp, fields, level + 1, key) : []
        };
      });
    }

    function flattenRows(nodes, out = []) {
      nodes.forEach(n => {
        out.push({ ...n, kind: 'data' });
        if (n.hasChildren && n.isExpanded) {
          flattenRows(n.children, out);
          out.push({
            key: n.key + '|||SUB',
            label: n.label + ' Total',
            level: n.level,
            hasChildren: false,
            isExpanded: false,
            rowIndices: n.rowIndices,
            kind: 'subtotal'
          });
        }
      });
      return out;
    }

    function renderAll() {
      const fields = getFields();
      document.getElementById('datasetMeta').textContent =
        rowsData.length.toLocaleString() + ' rows · ' + fields.length + ' columns';
      document.getElementById('fieldCount').textContent = fields.length + ' fields';

      const fl = document.getElementById('fieldsList');
      fl.innerHTML = '';
      fields.forEach(f => {
        const div = document.createElement('div');
        div.className = 'field-row';
        div.draggable = true;
        div.ondragstart = () => { dragPayload = { field: f, from: 'pool' }; };
        const span = document.createElement('span');
        span.textContent = f;
        const btns = document.createElement('span');
        ['R', 'C', 'V'].forEach(z => {
          const b = document.createElement('button');
          b.textContent = '+' + z;
          b.style.height = '20px';
          b.style.padding = '0 5px';
          b.style.fontSize = '10px';
          b.style.marginLeft = '3px';
          b.onclick = () => addFieldToZone(f, z === 'R' ? 'rows' : z === 'C' ? 'columns' : 'values');
          btns.appendChild(b);
        });
        div.appendChild(span);
        div.appendChild(btns);
        fl.appendChild(div);
      });

      renderZone('zoneFilters', config.filters, 'filters');
      renderZone('zoneColumns', config.columns, 'columns');
      renderZone('zoneRows', config.rows, 'rows');
      renderZone('zoneValues', config.values, 'values');

      const q = globalSearch.toLowerCase();
      const filteredIndices = [];
      for (let i = 0; i < rowsData.length; i++) {
        const r = rowsData[i];
        let ok = true;
        for (const f of config.filters) {
          if (f.excludedValues && f.excludedValues.includes(String(r[f.field] ?? '(Blank)'))) {
            ok = false; break;
          }
        }
        if (!ok) continue;
        if (q && !Object.values(r).some(v => String(v ?? '').toLowerCase().includes(q))) continue;
        filteredIndices.push(i);
      }

      const effValues = config.values.length
        ? config.values
        : [{ id: '__cnt__', field: '__records__', aggregation: 'count' }];

      const rowTree = buildTree(filteredIndices, config.rows);
      const flatRows = config.rows.length ? flattenRows(rowTree) : [];
      flatRows.push({
        key: '__GT__', label: 'Grand Total', level: 0,
        hasChildren: false, isExpanded: false, rowIndices: filteredIndices, kind: 'grandtotal'
      });

      let colLeaves = [];
      if (config.columns.length) {
        const colMap = new Map();
        filteredIndices.forEach(i => {
          const lbl = config.columns.map(cf => String(rowsData[i][cf] ?? '(Blank)')).join(' / ');
          if (!colMap.has(lbl)) colMap.set(lbl, []);
          colMap.get(lbl).push(i);
        });
        colLeaves = Array.from(colMap.keys()).sort().map(lbl => ({
          key: lbl, label: lbl, indices: colMap.get(lbl)
        }));
      }
      colLeaves.push({ key: '__GT_COL__', label: 'Grand Total', indices: filteredIndices });

      const tbl = document.getElementById('pivotTable');
      let html = '<thead><tr><th>Row Label</th>';
      colLeaves.forEach(c => {
        effValues.forEach(vf => {
          const m = vf.field === '__records__' ? 'Count' : vf.aggregation.toUpperCase() + ' ' + vf.field;
          const lbl = effValues.length > 1 ? c.label + ' · ' + m : c.label;
          html += '<th class="num">' + escapeHtml(lbl) + '</th>';
        });
      });
      html += '</tr></thead><tbody>';

      const colSets = colLeaves.map(c => new Set(c.indices));
      flatRows.forEach(r => {
        const cls = r.kind === 'subtotal' ? 'subtotal' : r.kind === 'grandtotal' ? 'grandtotal' : '';
        html += '<tr class="' + cls + '">';
        const pad = 10 + r.level * 18;
        let toggle = '';
        if (r.hasChildren) {
          toggle = '<button class="toggle-btn" data-toggle-key="' + escapeHtml(r.key) + '">' + (r.isExpanded ? '▾' : '▸') + '</button>';
        }
        html += '<td style="padding-left:' + pad + 'px;font-weight:' + (r.hasChildren || r.kind !== 'data' ? '600' : '400') + '">' + toggle + escapeHtml(r.label) + '</td>';
        colLeaves.forEach((c, cIdx) => {
          const cSet = colSets[cIdx];
          const inter = c.key === '__GT_COL__' ? r.rowIndices : r.rowIndices.filter(idx => cSet.has(idx));
          effValues.forEach(vf => {
            const val = computeAgg(inter, vf);
            html += '<td class="num">' + fmtNum(val) + '</td>';
          });
        });
        html += '</tr>';
      });
      html += '</tbody>';
      tbl.innerHTML = html;

      tbl.querySelectorAll('[data-toggle-key]').forEach(btn => {
        btn.onclick = () => {
          const k = btn.getAttribute('data-toggle-key');
          if (expandedRows.has(k)) expandedRows.delete(k);
          else expandedRows.add(k);
          renderAll();
        };
      });

      const chartRows = flatRows.filter(r => r.kind === 'data' && !(r.hasChildren && r.isExpanded));
      renderChart(chartRows, colLeaves.filter(c => c.key !== '__GT_COL__'), effValues[0]);
    }

    function renderZone(elId, items, zone) {
      const box = document.getElementById(elId);
      box.innerHTML = '';
      if (!items.length) {
        box.innerHTML = '<div style="font-size:11px;color:#94A3B8;padding:4px;">Drop field here</div>';
        return;
      }
      items.forEach((item, idx) => {
        const div = document.createElement('div');
        div.className = 'chip';
        const label = typeof item === 'string' ? item : item.field;
        const left = document.createElement('span');
        left.textContent = label;
        const right = document.createElement('span');
        if (zone === 'values') {
          const sel = document.createElement('select');
          sel.style.height = '22px'; sel.style.fontSize = '11px'; sel.style.padding = '0 4px';
          ['sum','count','avg','min','max','distinct'].forEach(op => {
            const opt = document.createElement('option');
            opt.value = op; opt.textContent = op.toUpperCase();
            if (item.aggregation === op) opt.selected = true;
            sel.appendChild(opt);
          });
          sel.onchange = (e) => { item.aggregation = e.target.value; renderAll(); };
          right.appendChild(sel);
        }
        const rm = document.createElement('button');
        rm.textContent = '×';
        rm.onclick = () => { items.splice(idx, 1); renderAll(); };
        right.appendChild(rm);
        div.appendChild(left);
        div.appendChild(right);
        box.appendChild(div);
      });
    }

    function addFieldToZone(field, zone) {
      if (zone === 'rows' && !config.rows.includes(field)) config.rows.push(field);
      if (zone === 'columns' && !config.columns.includes(field)) config.columns.push(field);
      if (zone === 'values') {
        config.values.push({ id: 'v-' + Date.now(), field, aggregation: 'sum', displayAs: 'value', format: 'auto' });
      }
      if (zone === 'filters' && !config.filters.some(f => f.field === field)) {
        config.filters.push({ field, excludedValues: [] });
      }
      renderAll();
    }

    function renderChart(topRows, seriesCols, vf) {
      const container = document.getElementById('chartContainer');
      const W = container.clientWidth || 720;
      const H = 250;
      const pad = { t: 18, r: 20, b: 42, l: 68 };
      const cw = W - pad.l - pad.r;
      const ch = H - pad.t - pad.b;
      const palette = ['#15803D', '#0284C7', '#D97706', '#4F46E5', '#0D9488', '#DC2626'];

      const cats = topRows.slice(0, 14);
      const series = seriesCols.length ? seriesCols.slice(0, 6) : [{ key: '__ALL__', label: vf.field === '__records__' ? 'Count' : vf.field, indices: null }];

      document.getElementById('chartSubtitle').textContent =
        (vf.field === '__records__' ? 'Record Count' : vf.aggregation.toUpperCase() + ' of ' + vf.field);

      if (!cats.length) {
        container.innerHTML = '<div style="text-align:center;padding-top:90px;color:#94A3B8;">Add a Row field to visualize chart</div>';
        return;
      }

      const matrix = cats.map(r => series.map(s => {
        const inter = s.indices ? r.rowIndices.filter(i => s.indices.includes(i)) : r.rowIndices;
        return computeAgg(inter, vf) || 0;
      }));

      let maxVal = 0;
      if (chartType === 'stackedBar') {
        matrix.forEach(rowVals => { maxVal = Math.max(maxVal, rowVals.reduce((a, b) => a + b, 0)); });
      } else {
        matrix.forEach(rowVals => rowVals.forEach(v => { maxVal = Math.max(maxVal, v); }));
      }
      if (maxVal <= 0) maxVal = 1;

      let svg = '<svg width="100%" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">';
      for (let g = 0; g <= 4; g++) {
        const y = pad.t + ch - (ch * g) / 4;
        const val = (maxVal * g) / 4;
        svg += '<line x1="' + pad.l + '" y1="' + y + '" x2="' + (W - pad.r) + '" y2="' + y + '" stroke="#E2E8F0" />';
        svg += '<text x="' + (pad.l - 8) + '" y="' + (y + 4) + '" text-anchor="end" font-size="10" fill="#64748B">' + fmtNum(val) + '</text>';
      }

      const slotW = cw / cats.length;
      if (chartType === 'line') {
        series.forEach((s, sIdx) => {
          const pts = cats.map((_, cIdx) => {
            const x = pad.l + cIdx * slotW + slotW / 2;
            const y = pad.t + ch - (matrix[cIdx][sIdx] / maxVal) * ch;
            return x + ',' + y;
          }).join(' ');
          svg += '<polyline fill="none" stroke="' + palette[sIdx % palette.length] + '" stroke-width="2.2" points="' + pts + '" />';
        });
      } else {
        cats.forEach((c, cIdx) => {
          let stackY = pad.t + ch;
          const groupW = Math.min(48, slotW * 0.72);
          const barW = chartType === 'stackedBar' ? groupW : groupW / series.length;
          series.forEach((s, sIdx) => {
            const v = matrix[cIdx][sIdx];
            const bh = (v / maxVal) * ch;
            const x = pad.l + cIdx * slotW + (slotW - groupW) / 2 + (chartType === 'stackedBar' ? 0 : sIdx * barW);
            const y = chartType === 'stackedBar' ? stackY - bh : pad.t + ch - bh;
            if (chartType === 'stackedBar') stackY = y;
            svg += '<rect x="' + x + '" y="' + y + '" width="' + Math.max(2, barW - 1) + '" height="' + bh + '" fill="' + palette[sIdx % palette.length] + '" rx="2"><title>' + escapeHtml(c.label + ' · ' + s.label + ': ' + fmtNum(v)) + '</title></rect>';
          });
        });
      }

      cats.forEach((c, cIdx) => {
        const x = pad.l + cIdx * slotW + slotW / 2;
        svg += '<text x="' + x + '" y="' + (H - 16) + '" text-anchor="middle" font-size="10" fill="#475569">' + escapeHtml(c.label.slice(0, 12)) + '</text>';
      });
      svg += '</svg>';
      container.innerHTML = svg;
    }

    document.querySelectorAll('.zone-box').forEach(el => {
      el.ondragover = (e) => e.preventDefault();
      el.ondrop = (e) => {
        e.preventDefault();
        if (!dragPayload) return;
        addFieldToZone(dragPayload.field, el.getAttribute('data-zone'));
        dragPayload = null;
      };
    });

    document.getElementById('searchInput').oninput = (e) => { globalSearch = e.target.value; renderAll(); };
    document.getElementById('chartTypeSelect').onchange = (e) => { chartType = e.target.value; renderAll(); };
    document.getElementById('expandAllBtn').onclick = () => {
      const collect = (nodes) => nodes.forEach(n => { if (n.hasChildren) { expandedRows.add(n.key); collect(n.children); } });
      collect(buildTree(rowsData.map((_, i) => i), config.rows));
      renderAll();
    };
    document.getElementById('collapseAllBtn').onclick = () => { expandedRows.clear(); renderAll(); };
    document.getElementById('fetchUrlBtn').onclick = async () => {
      const u = document.getElementById('urlInput').value.trim();
      if (!u) return;
      showError('');
      try {
        const res = await fetch(u);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const text = await res.text();
        if (text.trim().startsWith('{') || text.trim().startsWith('[')) {
          rowsData = extractJsonRows(JSON.parse(text));
        } else {
          rowsData = parseCsv(text);
        }
        expandedRows.clear();
        renderAll();
      } catch (err) {
        showError('Unable to fetch URL directly from browser (often due to CORS when opened locally). Use "Open File" to load a local CSV or JSON file.');
      }
    };
    document.getElementById('fileInput').onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      showError('');
      const text = await file.text();
      if (file.name.endsWith('.json')) rowsData = extractJsonRows(JSON.parse(text));
      else rowsData = parseCsv(text);
      expandedRows.clear();
      renderAll();
    };
    document.getElementById('exportCsvBtn').onclick = () => {
      const rows = Array.from(document.querySelectorAll('#pivotTable tr')).map(tr =>
        Array.from(tr.children).map(td => '"' + td.textContent.replace(/"/g, '""') + '"').join(',')
      );
      const blob = new Blob([rows.join('\\n')], { type: 'text/csv' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'pivotsheet-export.csv';
      a.click();
    };

    renderAll();
  </script>
</body>
</html>`;
}
