import { formatPivotValue, getMetricHeaderTitle, GRAND_TOTAL_COL_KEY } from './pivotEngine.js';

const SERIES_PALETTE = [
  '#15803D', // Forest Emerald
  '#0284C7', // Crisp Cerulean
  '#D97706', // Warm Amber
  '#4F46E5', // Indigo
  '#0D9488', // Teal
  '#DC2626', // Crimson
  '#7C3AED', // Violet
  '#64748B', // Slate
];

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function chooseChartRows(result) {
  // Show visible leaf data rows (or expanded deepest visible data rows) so expanding/collapsing dynamically updates the chart!
  const dataRows = result.flattenedRows.filter((r) => r.kind === 'data');
  if (dataRows.length === 0) return [];

  // Prefer leaf/unexpanded visible nodes so parent totals don't double-count expanded children
  const visibleLeaves = dataRows.filter((r) => !(r.hasChildren && r.isExpanded));
  const chosen = visibleLeaves.length > 0 ? visibleLeaves : dataRows;
  return chosen.slice(0, 18);
}

function chooseChartCols(result) {
  const nonTotalCols = result.flattenedCols.filter(
    (c) => c.key !== GRAND_TOTAL_COL_KEY && c.kind !== 'subtotal'
  );
  if (nonTotalCols.length > 0) {
    return nonTotalCols.slice(0, 8);
  }
  return result.flattenedCols.filter((c) => c.key === GRAND_TOTAL_COL_KEY);
}

export function renderPivotChart({
  stageEl,
  legendEl,
  subtitleEl,
  result,
  chartType,
  metricId,
}) {
  if (!stageEl || !legendEl || !subtitleEl) return;

  const targetVf =
    result.effectiveValues.find((v) => v.id === metricId) || result.effectiveValues[0];
  if (!targetVf) {
    stageEl.innerHTML = '';
    legendEl.innerHTML = '';
    subtitleEl.textContent = '';
    return;
  }

  const rows = chooseChartRows(result);
  const cols = chooseChartCols(result);

  const metricTitle = getMetricHeaderTitle(targetVf);
  subtitleEl.textContent = `${metricTitle} · ${rows.length} ${rows.length === 1 ? 'category' : 'categories'}`;

  if (rows.length === 0 || cols.length === 0) {
    legendEl.innerHTML = '';
    stageEl.innerHTML =
      '<div class="h-full flex items-center justify-center text-xs text-[#64748B] border border-dashed border-[#E2E8F0] rounded-md bg-[#F8FAFC]">Assign at least one Row field to visualize the pivot chart.</div>';
    return;
  }

  const seriesList = cols.map((c, idx) => ({
    key: c.key,
    label: c.key === GRAND_TOTAL_COL_KEY ? metricTitle : c.pathLabels.join(' / '),
    color: SERIES_PALETTE[idx % SERIES_PALETTE.length],
  }));

  legendEl.innerHTML = seriesList
    .map(
      (s) =>
        `<span class="inline-flex items-center gap-1.5 whitespace-nowrap"><span class="w-2.5 h-2.5 rounded-xs inline-block" style="background:${s.color}"></span><span>${escapeHtml(s.label)}</span></span>`
    )
    .join('');

  const matrix = rows.map((r) => {
    const fullLabel = r.parentPath && r.parentPath.length > 0 ? `${r.parentPath.join(' / ')} / ${r.label}` : r.label;
    return {
      rowKey: r.key,
      label: r.label,
      fullLabel,
      values: seriesList.map((s) => {
        const cell = result.cells[r.key]?.[s.key]?.[targetVf.id];
        const v = cell?.display ?? 0;
        return Number.isFinite(v) ? v : 0;
      }),
    };
  });

  let maxVal = 0;
  let minVal = 0;
  if (chartType === 'stackedBar') {
    for (const row of matrix) {
      const posSum = row.values.reduce((acc, v) => acc + Math.max(0, v), 0);
      const negSum = row.values.reduce((acc, v) => acc + Math.min(0, v), 0);
      if (posSum > maxVal) maxVal = posSum;
      if (negSum < minVal) minVal = negSum;
    }
  } else {
    for (const row of matrix) {
      for (const v of row.values) {
        if (v > maxVal) maxVal = v;
        if (v < minVal) minVal = v;
      }
    }
  }

  if (maxVal === minVal) {
    maxVal = minVal + 1;
  }
  const range = maxVal - minVal;

  const width = Math.max(stageEl.clientWidth || 760, 480);
  const height = 264;
  const pad = { top: 14, right: 18, bottom: 48, left: 76 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const yForValue = (val) => pad.top + ((maxVal - val) / range) * plotH;
  const zeroY = yForValue(0);

  const svgParts = [];
  svgParts.push(
    `<svg width="100%" height="${height}" viewBox="0 0 ${width} ${height}" class="select-none overflow-visible">`
  );

  // Horizontal gridlines & tabular Y ticks
  const gridSteps = 4;
  for (let i = 0; i <= gridSteps; i++) {
    const val = minVal + (range * i) / gridSteps;
    const y = yForValue(val);
    svgParts.push(
      `<line x1="${pad.left}" y1="${y}" x2="${width - pad.right}" y2="${y}" stroke="${
        Math.abs(val) < 1e-9 ? '#CBD5E1' : '#F1F5F9'
      }" stroke-width="1" />`
    );
    svgParts.push(
      `<text x="${pad.left - 8}" y="${y + 3.5}" text-anchor="end" font-size="11" font-family="IBM Plex Mono, monospace" fill="#64748B">${escapeHtml(
        formatPivotValue(val, targetVf)
      )}</text>`
    );
  }

  const slotW = plotW / matrix.length;

  if (chartType === 'line') {
    seriesList.forEach((series, sIdx) => {
      const points = matrix.map((row, rIdx) => {
        const x = pad.left + rIdx * slotW + slotW / 2;
        const y = yForValue(row.values[sIdx]);
        return { x, y, val: row.values[sIdx], row };
      });
      const polyPoints = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
      svgParts.push(
        `<polyline fill="none" stroke="${series.color}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" points="${polyPoints}" />`
      );
      points.forEach((p) => {
        svgParts.push(
          `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4" fill="#FFFFFF" stroke="${series.color}" stroke-width="2" class="chart-hit cursor-pointer" data-cat="${escapeHtml(
            p.row.fullLabel
          )}" data-series="${escapeHtml(series.label)}" data-val="${escapeHtml(
            formatPivotValue(p.val, targetVf)
          )}" />`
        );
      });
    });
  } else {
    const groupW = Math.min(54, slotW * 0.72);
    matrix.forEach((row, rIdx) => {
      const groupLeft = pad.left + rIdx * slotW + (slotW - groupW) / 2;
      if (chartType === 'stackedBar') {
        let posBaseY = zeroY;
        let negBaseY = zeroY;
        seriesList.forEach((series, sIdx) => {
          const val = row.values[sIdx];
          const barH = Math.abs((val / range) * plotH);
          let y;
          if (val >= 0) {
            y = posBaseY - barH;
            posBaseY = y;
          } else {
            y = negBaseY;
            negBaseY += barH;
          }
          svgParts.push(
            `<rect x="${groupLeft.toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(
              3,
              groupW
            ).toFixed(1)}" height="${Math.max(1, barH).toFixed(1)}" fill="${
              series.color
            }" rx="1.5" class="chart-hit cursor-pointer transition-opacity hover:opacity-85" data-cat="${escapeHtml(
              row.fullLabel
            )}" data-series="${escapeHtml(series.label)}" data-val="${escapeHtml(
              formatPivotValue(val, targetVf)
            )}" />`
          );
        });
      } else {
        const gap = seriesList.length > 1 ? 2 : 0;
        const barW = Math.max(3, (groupW - gap * (seriesList.length - 1)) / seriesList.length);
        seriesList.forEach((series, sIdx) => {
          const val = row.values[sIdx];
          const barH = Math.abs((val / range) * plotH);
          const x = groupLeft + sIdx * (barW + gap);
          const y = val >= 0 ? zeroY - barH : zeroY;
          svgParts.push(
            `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(
              1
            )}" height="${Math.max(1, barH).toFixed(1)}" fill="${
              series.color
            }" rx="1.5" class="chart-hit cursor-pointer transition-opacity hover:opacity-85" data-cat="${escapeHtml(
              row.fullLabel
            )}" data-series="${escapeHtml(series.label)}" data-val="${escapeHtml(
              formatPivotValue(val, targetVf)
            )}" />`
          );
        });
      }
    });
  }

  // X-axis baseline and category labels
  svgParts.push(
    `<line x1="${pad.left}" y1="${pad.top + plotH}" x2="${width - pad.right}" y2="${
      pad.top + plotH
    }" stroke="#CBD5E1" stroke-width="1" />`
  );

  const maxChars = Math.max(6, Math.floor((slotW - 6) / 6.2));
  matrix.forEach((row, rIdx) => {
    const x = pad.left + rIdx * slotW + slotW / 2;
    const truncated =
      row.label.length > maxChars ? `${row.label.slice(0, maxChars - 1)}…` : row.label;
    svgParts.push(
      `<text x="${x.toFixed(1)}" y="${height - 24}" text-anchor="middle" font-size="11" fill="#475569">${escapeHtml(
        truncated
      )}</text>`
    );
  });

  svgParts.push('</svg>');

  stageEl.innerHTML = `${svgParts.join('')}<div id="chartTooltip" class="hidden pointer-events-none absolute z-20 px-2.5 py-1.5 bg-[#0F172A] text-white text-xs rounded-md shadow-md whitespace-nowrap"></div>`;

  const tooltip = stageEl.querySelector('#chartTooltip');
  stageEl.querySelectorAll('.chart-hit').forEach((el) => {
    el.addEventListener('mouseenter', (e) => {
      if (!tooltip) return;
      const cat = el.getAttribute('data-cat') || '';
      const ser = el.getAttribute('data-series') || '';
      const val = el.getAttribute('data-val') || '';
      tooltip.innerHTML = `<div class="font-semibold">${escapeHtml(cat)}</div><div class="text-[#CBD5E1] font-mono tabular-nums">${escapeHtml(ser)}: <span class="text-white font-semibold">${escapeHtml(val)}</span></div>`;
      tooltip.classList.remove('hidden');
      positionTooltip(e, stageEl, tooltip);
    });
    el.addEventListener('mousemove', (e) => {
      if (tooltip) positionTooltip(e, stageEl, tooltip);
    });
    el.addEventListener('mouseleave', () => {
      if (tooltip) tooltip.classList.add('hidden');
    });
  });
}

function positionTooltip(event, stageEl, tooltip) {
  const rect = stageEl.getBoundingClientRect();
  let left = event.clientX - rect.left + 12;
  let top = event.clientY - rect.top - 36;
  if (left + 200 > rect.width) left = Math.max(8, event.clientX - rect.left - 180);
  if (top < 4) top = event.clientY - rect.top + 14;
  tooltip.style.left = `${left}px`;
  tooltip.style.top = `${top}px`;
}
