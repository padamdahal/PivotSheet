import { parseNumericValue } from './dataParser.js';

export const GRAND_TOTAL_ROW_KEY = '__GRAND_TOTAL_ROW__';
export const GRAND_TOTAL_COL_KEY = '__GRAND_TOTAL_COL__';

export function getValueLabel(val) {
  if (val === null || val === undefined || val === '') return '(Blank)';
  return String(val).trim() || '(Blank)';
}

export function inferAutoFormat(fieldName, agg) {
  if (agg === 'count' || agg === 'distinct') return 'number';
  const lower = fieldName.toLowerCase();
  if (
    lower.includes('revenue') ||
    lower.includes('profit') ||
    lower.includes('cost') ||
    lower.includes('price') ||
    lower.includes('mrr') ||
    lower.includes('arr') ||
    lower.includes('usd') ||
    lower.includes('sales') ||
    lower.includes('amount') ||
    lower.includes('budget')
  ) {
    return 'currency';
  }
  if (
    lower.includes('pct') ||
    lower.includes('percent') ||
    lower.includes('margin') ||
    lower.includes('rate')
  ) {
    return 'percent';
  }
  return 'number';
}

export function formatPivotValue(value, valueField) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';

  if (valueField.displayAs && valueField.displayAs !== 'value') {
    return `${(value * 100).toFixed(1)}%`;
  }

  const fmt =
    valueField.format === 'auto'
      ? inferAutoFormat(valueField.field, valueField.aggregation)
      : valueField.format;

  if (fmt === 'percent') {
    const normalized = Math.abs(value) <= 1 && value !== 0 ? value * 100 : value;
    return `${normalized.toLocaleString(undefined, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    })}%`;
  }

  if (fmt === 'currency') {
    return value.toLocaleString(undefined, {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: Math.abs(value) >= 100 || Number.isInteger(value) ? 0 : 2,
      maximumFractionDigits: Math.abs(value) >= 100 || Number.isInteger(value) ? 0 : 2,
    });
  }

  const isInt = Math.abs(value - Math.round(value)) < 1e-6;
  return value.toLocaleString(undefined, {
    minimumFractionDigits: isInt ? 0 : 2,
    maximumFractionDigits: isInt ? 0 : 2,
  });
}

export function getMetricHeaderTitle(vf) {
  if (vf.label) return vf.label;
  if (vf.field === '__records__') return 'Record Count';
  const aggLabels = {
    sum: 'Sum of',
    count: 'Count of',
    distinct: 'Distinct',
    avg: 'Avg of',
    min: 'Min of',
    max: 'Max of',
  };
  const base = `${aggLabels[vf.aggregation] || 'Sum of'} ${vf.field}`;
  if (vf.displayAs === 'pctGrand') return `${base} (% Total)`;
  if (vf.displayAs === 'pctRow') return `${base} (% Row)`;
  if (vf.displayAs === 'pctCol') return `${base} (% Col)`;
  return base;
}

export function computeAggregate(rows, indices, vf) {
  if (!indices || indices.length === 0) return null;

  if (vf.field === '__records__' || vf.aggregation === 'count') {
    if (vf.field === '__records__') return indices.length;
    let nonEmpty = 0;
    for (const idx of indices) {
      const v = rows[idx]?.[vf.field];
      if (v !== null && v !== undefined && v !== '') nonEmpty++;
    }
    return nonEmpty;
  }

  if (vf.aggregation === 'distinct') {
    const uniq = new Set();
    for (const idx of indices) {
      const v = rows[idx]?.[vf.field];
      if (v !== null && v !== undefined && v !== '') uniq.add(String(v));
    }
    return uniq.size;
  }

  let sum = 0;
  let validCount = 0;
  let minVal = Infinity;
  let maxVal = -Infinity;

  for (const idx of indices) {
    const num = parseNumericValue(rows[idx]?.[vf.field]);
    if (num !== null) {
      sum += num;
      validCount++;
      if (num < minVal) minVal = num;
      if (num > maxVal) maxVal = num;
    }
  }

  if (validCount === 0) return null;
  if (vf.aggregation === 'sum') return sum;
  if (vf.aggregation === 'avg') return sum / validCount;
  if (vf.aggregation === 'min') return minVal;
  if (vf.aggregation === 'max') return maxVal;
  return sum;
}

export function buildHierarchyTree(rows, indices, fields, expandedSet, level = 0, parentKey = '') {
  if (level >= fields.length || indices.length === 0) return [];
  const field = fields[level];

  const groups = new Map();
  for (const idx of indices) {
    const label = getValueLabel(rows[idx]?.[field]);
    let arr = groups.get(label);
    if (!arr) {
      arr = [];
      groups.set(label, arr);
    }
    arr.push(idx);
  }

  const sortedLabels = Array.from(groups.keys()).sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
  );

  return sortedLabels.map((label) => {
    const nodeKey = parentKey ? `${parentKey}|||${field}=${label}` : `${field}=${label}`;
    const groupIndices = groups.get(label);
    const hasChildren = level + 1 < fields.length;
    const isExpanded = hasChildren && expandedSet.has(nodeKey);
    const children = hasChildren
      ? buildHierarchyTree(rows, groupIndices, fields, expandedSet, level + 1, nodeKey)
      : [];

    return {
      key: nodeKey,
      label,
      field,
      level,
      children,
      hasChildren,
      isExpanded,
      rowIndices: groupIndices,
    };
  });
}

function sortTreeByConfig(nodes, rows, sortBy, colLeafIndicesMap, effectiveValues) {
  if (!sortBy || nodes.length <= 1) return nodes;

  const targetVf =
    effectiveValues.find((v) => v.id === sortBy.valueId) || effectiveValues[0];

  const sorted = [...nodes].sort((a, b) => {
    if (sortBy.target === 'rowLabel') {
      const cmp = a.label.localeCompare(b.label, undefined, {
        numeric: true,
        sensitivity: 'base',
      });
      return sortBy.direction === 'asc' ? cmp : -cmp;
    }

    let valA = null;
    let valB = null;

    if (sortBy.target === 'grandTotal' || !sortBy.colKey || sortBy.colKey === GRAND_TOTAL_COL_KEY) {
      valA = computeAggregate(rows, a.rowIndices, targetVf);
      valB = computeAggregate(rows, b.rowIndices, targetVf);
    } else {
      const colSet = new Set(colLeafIndicesMap.get(sortBy.colKey) || []);
      const interA = a.rowIndices.filter((idx) => colSet.has(idx));
      const interB = b.rowIndices.filter((idx) => colSet.has(idx));
      valA = computeAggregate(rows, interA, targetVf);
      valB = computeAggregate(rows, interB, targetVf);
    }

    const numA = valA ?? (sortBy.direction === 'asc' ? Infinity : -Infinity);
    const numB = valB ?? (sortBy.direction === 'asc' ? Infinity : -Infinity);
    return sortBy.direction === 'asc' ? numA - numB : numB - numA;
  });

  return sorted.map((node) => ({
    ...node,
    children: sortTreeByConfig(
      node.children,
      rows,
      sortBy,
      colLeafIndicesMap,
      effectiveValues
    ),
  }));
}

function flattenRowTree(nodes, showRowSubtotals, parentPath = []) {
  const out = [];
  for (const node of nodes) {
    const currentPath = [...parentPath, node.label];
    out.push({
      key: node.key,
      label: node.label,
      field: node.field,
      level: node.level,
      kind: 'data',
      hasChildren: node.hasChildren,
      isExpanded: node.isExpanded,
      parentPath,
      rowIndices: node.rowIndices,
    });

    if (node.hasChildren && node.isExpanded) {
      const childRows = flattenRowTree(node.children, showRowSubtotals, currentPath);
      out.push(...childRows);
      if (showRowSubtotals) {
        out.push({
          key: `${node.key}|||__SUBTOTAL__`,
          label: `${node.label} Total`,
          field: node.field,
          level: node.level,
          kind: 'subtotal',
          hasChildren: false,
          isExpanded: false,
          parentPath,
          rowIndices: node.rowIndices,
        });
      }
    }
  }
  return out;
}

function flattenColTree(nodes, showColSubtotals, parentLabels = []) {
  const leaves = [];
  for (const node of nodes) {
    const pathLabels = [...parentLabels, node.label];
    if (!node.hasChildren || !node.isExpanded) {
      leaves.push({
        key: node.key,
        pathLabels,
        kind: 'data',
        level: node.level,
        rowIndices: node.rowIndices,
      });
    } else {
      const childLeaves = flattenColTree(node.children, showColSubtotals, pathLabels);
      leaves.push(...childLeaves);
      if (showColSubtotals) {
        leaves.push({
          key: `${node.key}|||__SUBTOTAL__`,
          pathLabels: [...parentLabels, `${node.label} Total`],
          kind: 'subtotal',
          level: node.level,
          rowIndices: node.rowIndices,
        });
      }
    }
  }
  return leaves;
}

function getVisibleColDepth(nodes) {
  if (nodes.length === 0) return 0;
  let max = 1;
  for (const n of nodes) {
    if (n.hasChildren && n.isExpanded && n.children.length > 0) {
      max = Math.max(max, 1 + getVisibleColDepth(n.children));
    }
  }
  return max;
}

function getNodeVisibleLeafSpan(node, showColSubtotals) {
  if (!node.hasChildren || !node.isExpanded || node.children.length === 0) {
    return 1;
  }
  let span = 0;
  for (const ch of node.children) {
    span += getNodeVisibleLeafSpan(ch, showColSubtotals);
  }
  if (showColSubtotals) span += 1;
  return span;
}

function buildColHeaderRows(
  colTree,
  effectiveValues,
  showColSubtotals,
  showRowGrandTotal,
  allFilteredIndices
) {
  const metricCount = effectiveValues.length;
  const colDepth = getVisibleColDepth(colTree);

  if (colDepth === 0) {
    return [
      effectiveValues.map((vf) => ({
        key: `${GRAND_TOTAL_COL_KEY}::${vf.id}`,
        colLeafKey: GRAND_TOTAL_COL_KEY,
        valueId: vf.id,
        label: getMetricHeaderTitle(vf),
        level: 0,
        colSpan: 1,
        rowSpan: 1,
        kind: 'grandTotal',
        hasChildren: false,
        isExpanded: false,
        nodeKey: GRAND_TOTAL_COL_KEY,
        sortable: true,
      })),
    ];
  }

  const showMetricSubRow = metricCount > 1;
  const totalHeaderLevels = colDepth + (showMetricSubRow ? 1 : 0);
  const rows = Array.from({ length: totalHeaderLevels }, () => []);

  function walkColHeaders(nodes, level) {
    for (const node of nodes) {
      const leafSpan = getNodeVisibleLeafSpan(node, showColSubtotals);
      const colSpan = leafSpan * metricCount;

      if (!node.hasChildren || !node.isExpanded || node.children.length === 0) {
        const rowSpan = colDepth - level;
        rows[level].push({
          key: `hdr::${node.key}`,
          colLeafKey: node.key,
          valueId: effectiveValues[0].id,
          label: node.label,
          level,
          colSpan,
          rowSpan,
          kind: 'data',
          hasChildren: node.hasChildren,
          isExpanded: node.isExpanded,
          nodeKey: node.key,
          sortable: !showMetricSubRow,
        });
        if (showMetricSubRow) {
          for (const vf of effectiveValues) {
            rows[colDepth].push({
              key: `metric::${node.key}::${vf.id}`,
              colLeafKey: node.key,
              valueId: vf.id,
              label: getMetricHeaderTitle(vf),
              level: colDepth,
              colSpan: 1,
              rowSpan: 1,
              kind: 'data',
              hasChildren: false,
              isExpanded: false,
              nodeKey: node.key,
              sortable: true,
            });
          }
        }
      } else {
        rows[level].push({
          key: `hdr::${node.key}`,
          colLeafKey: node.key,
          valueId: effectiveValues[0].id,
          label: node.label,
          level,
          colSpan,
          rowSpan: 1,
          kind: 'data',
          hasChildren: node.hasChildren,
          isExpanded: node.isExpanded,
          nodeKey: node.key,
          sortable: false,
        });
        walkColHeaders(node.children, level + 1);
        if (showColSubtotals) {
          const subKey = `${node.key}|||__SUBTOTAL__`;
          rows[level + 1].push({
            key: `hdr::${subKey}`,
            colLeafKey: subKey,
            valueId: effectiveValues[0].id,
            label: `${node.label} Total`,
            level: level + 1,
            colSpan: metricCount,
            rowSpan: colDepth - (level + 1),
            kind: 'subtotal',
            hasChildren: false,
            isExpanded: false,
            nodeKey: subKey,
            sortable: !showMetricSubRow,
          });
          if (showMetricSubRow) {
            for (const vf of effectiveValues) {
              rows[colDepth].push({
                key: `metric::${subKey}::${vf.id}`,
                colLeafKey: subKey,
                valueId: vf.id,
                label: getMetricHeaderTitle(vf),
                level: colDepth,
                colSpan: 1,
                rowSpan: 1,
                kind: 'subtotal',
                hasChildren: false,
                isExpanded: false,
                nodeKey: subKey,
                sortable: true,
              });
            }
          }
        }
      }
    }
  }

  walkColHeaders(colTree, 0);

  if (showRowGrandTotal && allFilteredIndices.length > 0) {
    rows[0].push({
      key: `hdr::${GRAND_TOTAL_COL_KEY}`,
      colLeafKey: GRAND_TOTAL_COL_KEY,
      valueId: effectiveValues[0].id,
      label: 'Grand Total',
      level: 0,
      colSpan: metricCount,
      rowSpan: colDepth,
      kind: 'grandTotal',
      hasChildren: false,
      isExpanded: false,
      nodeKey: GRAND_TOTAL_COL_KEY,
      sortable: !showMetricSubRow,
    });
    if (showMetricSubRow) {
      for (const vf of effectiveValues) {
        rows[colDepth].push({
          key: `metric::${GRAND_TOTAL_COL_KEY}::${vf.id}`,
          colLeafKey: GRAND_TOTAL_COL_KEY,
          valueId: vf.id,
          label: getMetricHeaderTitle(vf),
          level: colDepth,
          colSpan: 1,
          rowSpan: 1,
          kind: 'grandTotal',
          hasChildren: false,
          isExpanded: false,
          nodeKey: GRAND_TOTAL_COL_KEY,
          sortable: true,
        });
      }
    }
  }

  return rows;
}

export function computePivotTable(rows, config, globalSearch) {
  const searchLower = (globalSearch || '').trim().toLowerCase();
  const excludedMaps = (config.filters || [])
    .filter((f) => f.excludedValues && f.excludedValues.length > 0)
    .map((f) => ({ field: f.field, excluded: new Set(f.excludedValues) }));

  const filteredRowIndices = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    let pass = true;
    for (const rule of excludedMaps) {
      const valStr = getValueLabel(row[rule.field]);
      if (rule.excluded.has(valStr)) {
        pass = false;
        break;
      }
    }
    if (!pass) continue;

    if (searchLower) {
      let matched = false;
      for (const val of Object.values(row)) {
        if (val !== null && val !== undefined && String(val).toLowerCase().includes(searchLower)) {
          matched = true;
          break;
        }
      }
      if (!matched) continue;
    }
    filteredRowIndices.push(i);
  }

  const effectiveValues =
    config.values && config.values.length > 0
      ? config.values
      : [
          {
            id: '__default_count__',
            field: '__records__',
            aggregation: 'count',
            displayAs: 'value',
            format: 'number',
          },
        ];

  const expandedRowSet = new Set(config.expandedRowKeys || []);
  const expandedColSet = new Set(config.expandedColKeys || []);

  const colTree = buildHierarchyTree(
    rows,
    filteredRowIndices,
    config.columns || [],
    expandedColSet
  );
  const flattenedCols =
    (config.columns || []).length > 0
      ? flattenColTree(colTree, config.showColSubtotals)
      : [];

  if ((config.columns || []).length === 0 || config.showRowGrandTotal) {
    flattenedCols.push({
      key: GRAND_TOTAL_COL_KEY,
      pathLabels: ['Grand Total'],
      kind: 'grandTotal',
      level: 0,
      rowIndices: filteredRowIndices,
    });
  }

  const colLeafIndicesMap = new Map();
  for (const colLeaf of flattenedCols) {
    colLeafIndicesMap.set(colLeaf.key, colLeaf.rowIndices);
  }

  const rawRowTree = buildHierarchyTree(
    rows,
    filteredRowIndices,
    config.rows || [],
    expandedRowSet
  );
  const rowTree = sortTreeByConfig(
    rawRowTree,
    rows,
    config.sortBy,
    colLeafIndicesMap,
    effectiveValues
  );

  const flattenedRows =
    (config.rows || []).length > 0
      ? flattenRowTree(rowTree, config.showRowSubtotals)
      : [];

  if ((config.rows || []).length === 0 || config.showColGrandTotal) {
    flattenedRows.push({
      key: GRAND_TOTAL_ROW_KEY,
      label: (config.rows || []).length === 0 ? 'All Records' : 'Grand Total',
      field: '',
      level: 0,
      kind: 'grandTotal',
      hasChildren: false,
      isExpanded: false,
      parentPath: [],
      rowIndices: filteredRowIndices,
    });
  }

  const colHeaderRows = buildColHeaderRows(
    colTree,
    effectiveValues,
    config.showColSubtotals,
    (config.columns || []).length > 0 ? config.showRowGrandTotal : false,
    filteredRowIndices
  );

  const colIndexSets = new Map();
  for (const c of flattenedCols) {
    colIndexSets.set(c.key, new Set(c.rowIndices));
  }

  const cells = {};
  const grandTotalsByValue = {};
  for (const vf of effectiveValues) {
    grandTotalsByValue[vf.id] = computeAggregate(rows, filteredRowIndices, vf);
  }

  for (const r of flattenedRows) {
    cells[r.key] = {};
    for (const c of flattenedCols) {
      cells[r.key][c.key] = {};
      let intersected;
      if (r.key === GRAND_TOTAL_ROW_KEY && c.key === GRAND_TOTAL_COL_KEY) {
        intersected = filteredRowIndices;
      } else if (r.key === GRAND_TOTAL_ROW_KEY) {
        intersected = c.rowIndices;
      } else if (c.key === GRAND_TOTAL_COL_KEY) {
        intersected = r.rowIndices;
      } else {
        const cSet = colIndexSets.get(c.key);
        intersected = r.rowIndices.filter((idx) => cSet.has(idx));
      }

      for (const vf of effectiveValues) {
        const raw = computeAggregate(rows, intersected, vf);
        cells[r.key][c.key][vf.id] = {
          raw,
          display: raw,
          count: intersected.length,
          rowIndices: intersected,
        };
      }
    }
  }

  for (const r of flattenedRows) {
    for (const c of flattenedCols) {
      for (const vf of effectiveValues) {
        const cell = cells[r.key][c.key][vf.id];
        if (cell.raw === null || vf.displayAs === 'value') continue;

        let denom = null;
        if (vf.displayAs === 'pctGrand') {
          denom = grandTotalsByValue[vf.id];
        } else if (vf.displayAs === 'pctRow') {
          const rowTotalKey = flattenedCols.some((fc) => fc.key === GRAND_TOTAL_COL_KEY)
            ? GRAND_TOTAL_COL_KEY
            : flattenedCols[flattenedCols.length - 1]?.key;
          denom = rowTotalKey ? cells[r.key][rowTotalKey]?.[vf.id]?.raw ?? null : null;
        } else if (vf.displayAs === 'pctCol') {
          const colTotalKey = flattenedRows.some((fr) => fr.key === GRAND_TOTAL_ROW_KEY)
            ? GRAND_TOTAL_ROW_KEY
            : flattenedRows[flattenedRows.length - 1]?.key;
          denom = colTotalKey ? cells[colTotalKey]?.[c.key]?.[vf.id]?.raw ?? null : null;
        }

        cell.display = denom && denom !== 0 ? cell.raw / denom : null;
      }
    }
  }

  return {
    filteredRowIndices,
    rowTree,
    colTree,
    flattenedRows,
    flattenedCols,
    colHeaderRows,
    effectiveValues,
    cells,
    grandTotalRowKey: GRAND_TOTAL_ROW_KEY,
    grandTotalColKey: GRAND_TOTAL_COL_KEY,
  };
}

export function collectExpandableKeys(nodes) {
  const keys = [];
  for (const node of nodes) {
    if (node.hasChildren) {
      keys.push(node.key);
      keys.push(...collectExpandableKeys(node.children));
    }
  }
  return keys;
}

export function suggestDefaultPivotConfig(dataset) {
  const fields = dataset.fields || [];
  const dimensionCandidates = fields.filter(
    (f) =>
      (f.type === 'string' || f.type === 'date' || f.type === 'boolean') &&
      f.distinctCount >= 2 &&
      f.distinctCount <= 40
  );
  const numericCandidates = fields.filter(
    (f) =>
      f.type === 'number' &&
      !f.name.toLowerCase().includes('id') &&
      !f.name.toLowerCase().includes('pct')
  );

  const rows = [];
  const sortedByLowCard = [...dimensionCandidates].sort(
    (a, b) => a.distinctCount - b.distinctCount
  );

  if (sortedByLowCard.length >= 1) rows.push(sortedByLowCard[0].name);
  if (sortedByLowCard.length >= 2) rows.push(sortedByLowCard[1].name);

  const colCandidate = sortedByLowCard.find(
    (f) => !rows.includes(f.name) && f.distinctCount >= 2 && f.distinctCount <= 8
  );
  const columns = colCandidate ? [colCandidate.name] : [];

  const values = numericCandidates.slice(0, 2).map((f, i) => ({
    id: `val-${i}-${f.name}`,
    field: f.name,
    aggregation: 'sum',
    displayAs: 'value',
    format: 'auto',
  }));

  const firstRowField = rows[0];
  const expandedRowKeys = [];
  if (firstRowField && rows.length > 1) {
    const firstFieldSchema = fields.find((f) => f.name === firstRowField);
    if (firstFieldSchema) {
      for (const val of firstFieldSchema.distinctValues.slice(0, 3)) {
        expandedRowKeys.push(`${firstRowField}=${val}`);
      }
    }
  }

  return {
    filters: [],
    columns,
    rows,
    values,
    showRowSubtotals: true,
    showColSubtotals: true,
    showRowGrandTotal: true,
    showColGrandTotal: true,
    expandedRowKeys,
    expandedColKeys: [],
    sortBy: null,
  };
}

export function exportPivotToCsv(result) {
  const escapeCsv = (val) => {
    const s = String(val ?? '');
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };

  const lines = [];
  const colHeaders = ['Row Label'];
  for (const col of result.flattenedCols) {
    for (const vf of result.effectiveValues) {
      const colPath = col.pathLabels.join(' / ');
      const metric = getMetricHeaderTitle(vf);
      colHeaders.push(result.effectiveValues.length > 1 ? `${colPath} — ${metric}` : colPath);
    }
  }
  lines.push(colHeaders.map(escapeCsv).join(','));

  for (const row of result.flattenedRows) {
    const indent = '  '.repeat(row.level);
    const cells = [`${indent}${row.label}`];
    for (const col of result.flattenedCols) {
      for (const vf of result.effectiveValues) {
        const agg = result.cells[row.key]?.[col.key]?.[vf.id];
        cells.push(formatPivotValue(agg?.display ?? null, vf));
      }
    }
    lines.push(cells.map(escapeCsv).join(','));
  }

  return lines.join('\n');
}
