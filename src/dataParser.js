import * as XLSX from 'xlsx';

/**
 * Flatten nested objects up to 2 levels deep so nested JSON records
 * become clean tabular columns suitable for pivoting.
 */
export function flattenRecord(obj, prefix = '', depth = 0) {
  const out = {};
  for (const [key, val] of Object.entries(obj)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    if (
      val !== null &&
      typeof val === 'object' &&
      !Array.isArray(val) &&
      !(val instanceof Date) &&
      depth < 2
    ) {
      Object.assign(out, flattenRecord(val, fullKey, depth + 1));
    } else if (Array.isArray(val)) {
      out[fullKey] = val
        .map((v) => (typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v ?? '')))
        .join(', ');
    } else if (val instanceof Date) {
      out[fullKey] = val.toISOString().slice(0, 10);
    } else {
      out[fullKey] = val;
    }
  }
  return out;
}

/**
 * Detect whether a parsed JSON payload is a DHIS2 Analytics response
 * ({ headers: [...], rows: [[...], ...], metaData?: { items | names } }).
 */
export function isDhis2AnalyticsPayload(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  if (!Array.isArray(obj.headers) || !Array.isArray(obj.rows)) return false;
  if (obj.headers.length === 0) return false;
  const firstHeader = obj.headers[0];
  return (
    firstHeader !== null &&
    typeof firstHeader === 'object' &&
    typeof firstHeader.name === 'string'
  );
}

function formatOptionLabelWithCode(label, code) {
  const cleanLabel = String(label || '').trim();
  const cleanCode = String(code ?? '').trim();
  if (!cleanLabel) return cleanCode;
  if (!cleanCode) return cleanLabel;
  if (cleanLabel.endsWith(`(${cleanCode})`)) return cleanLabel;
  return `${cleanLabel} (${cleanCode})`;
}

/**
 * Convert a DHIS2 Analytics JSON payload into flat tabular rows while
 * resolving UIDs to human-readable display names and OptionSet codes/UIDs
 * on Data Elements & Tracked Entity Attributes to "Label (code)".
 */
export function parseDhis2AnalyticsPayload(payload, optionSetLookup = null) {
  const headers = payload.headers || [];
  const rawRows = payload.rows || [];
  const metaItems = payload.metaData?.items || {};
  const metaNames = payload.metaData?.names || {};
  const optLookup = optionSetLookup || {};

  // Build deduplicated column labels + UID-to-column lookup map
  const seenLabels = new Map();
  const columnMeta = headers.map((h, idx) => {
    const baseLabel = (h.column || h.name || `Column_${idx + 1}`).trim();
    const count = seenLabels.get(baseLabel) || 0;
    seenLabels.set(baseLabel, count + 1);
    const label = count === 0 ? baseLabel : `${baseLabel} (${count + 1})`;
    const bareUid = h.name.includes('.') ? h.name.split('.').pop() : h.name;
    const optionSpec = optLookup[h.name] || (bareUid ? optLookup[bareUid] : null) || null;
    const hasOptionSet = Boolean(optionSpec || h.optionSet);
    const valueType = String(h.valueType || h.type || '').toUpperCase();
    // Columns with OptionSets are categorical (even if option codes are integers like 1, 2, 3)
    const isNumericHeader =
      !hasOptionSet &&
      (h.name === 'value' ||
        h.name === 'numerator' ||
        h.name === 'denominator' ||
        valueType.includes('NUMBER') ||
        valueType.includes('INTEGER') ||
        valueType.includes('PERCENTAGE') ||
        valueType.includes('UNIT_INTERVAL') ||
        valueType === 'DOUBLE');
    return {
      index: idx,
      uid: h.name,
      bareUid,
      label,
      hidden: Boolean(h.hidden),
      hasOptionSet,
      optionSpec,
      isNumericHeader,
      isMetaHeader: Boolean(h.meta) || h.name === 'pe' || h.name === 'ou' || h.name === 'dx' || h.name === 'co',
    };
  });

  const visibleCols = columnMeta.filter((c) => !c.hidden);
  const activeCols = visibleCols.length > 0 ? visibleCols : columnMeta;

  const dimensionUidToColumn = {};
  for (const col of activeCols) {
    dimensionUidToColumn[col.uid] = col.label;
    if (col.bareUid && !dimensionUidToColumn[col.bareUid]) {
      dimensionUidToColumn[col.bareUid] = col.label;
    }
  }

  const resolveSingleOption = (token, spec) => {
    const trimmed = String(token ?? '').trim();
    if (!trimmed) return null;
    if (spec) {
      const hit =
        spec.byCode?.[trimmed] ||
        spec.byId?.[trimmed] ||
        spec.byCodeLower?.[trimmed.toLowerCase()];
      if (hit) {
        return formatOptionLabelWithCode(hit.label, hit.code || trimmed);
      }
    }
    // Fallback to metaData.items when DHIS2 includes option UID -> { name, code }
    const metaHit = metaItems[trimmed];
    if (metaHit && typeof metaHit.name === 'string') {
      if (metaHit.code !== undefined && metaHit.code !== null && String(metaHit.code).trim() !== '') {
        return formatOptionLabelWithCode(metaHit.name, metaHit.code);
      }
      return metaHit.name;
    }
    return null;
  };

  const resolveLabel = (val, col) => {
    if (val === null || val === undefined || val === '') return '';

    // 1) OptionSet resolution for Tracked Entity Attributes and Data Elements -> "Label (code)"
    if (col.hasOptionSet) {
      const str = String(val).trim();
      if (!str) return '';

      const direct = resolveSingleOption(str, col.optionSpec);
      if (direct !== null) return direct;

      // Support MULTI_TEXT option sets (comma-separated option codes)
      if (str.includes(',')) {
        const parts = str.split(',').map((p) => p.trim()).filter(Boolean);
        if (parts.length > 1) {
          const resolvedParts = parts.map((p) => resolveSingleOption(p, col.optionSpec));
          if (resolvedParts.some((r) => r !== null)) {
            return parts.map((p, i) => resolvedParts[i] ?? p).join(', ');
          }
        }
      }

      if (typeof metaNames[str] === 'string') {
        return metaNames[str];
      }
      return str;
    }

    if (col.isNumericHeader) {
      const num = parseNumericValue(val);
      return num !== null ? num : val;
    }

    const str = String(val);
    // Resolve standard DHIS2 UIDs (ou, pe, dx, etc.) via metaData.items or metaData.names
    if (metaItems[str] && typeof metaItems[str].name === 'string') {
      return metaItems[str].name;
    }
    if (typeof metaNames[str] === 'string') {
      return metaNames[str];
    }
    // Check if value is numeric (unless it's a date/period/event ID)
    if (
      !col.isMetaHeader &&
      col.uid !== 'psi' &&
      col.uid !== 'tei' &&
      col.uid !== 'eventdate' &&
      !isLikelyDateString(str)
    ) {
      const num = parseNumericValue(str);
      if (num !== null) return num;
    }
    return str;
  };

  const rows = rawRows.map((rowArr) => {
    const record = {};
    for (const col of activeCols) {
      record[col.label] = resolveLabel(rowArr[col.index], col);
    }
    return record;
  });

  return {
    rows,
    dimensionUidToColumn,
    headerCount: activeCols.length,
  };
}

export function discoverJsonArrayCandidates(root) {
  const candidates = [];

  function walk(node, path, depth) {
    if (depth > 4 || node === null || node === undefined) return;
    if (Array.isArray(node)) {
      if (node.length > 0 && typeof node[0] === 'object' && node[0] !== null && !Array.isArray(node[0])) {
        candidates.push({
          path: path || '$',
          label: path ? `${path} (${node.length} rows)` : `Root Array (${node.length} rows)`,
          rowCount: node.length,
        });
      } else if (node.length > 0 && path === '') {
        candidates.push({
          path: '$',
          label: `Root Array (${node.length} items)`,
          rowCount: node.length,
        });
      }
      return;
    }
    if (typeof node === 'object') {
      for (const [k, v] of Object.entries(node)) {
        const nextPath = path ? `${path}.${k}` : k;
        walk(v, nextPath, depth + 1);
      }
    }
  }

  walk(root, '', 0);
  return candidates.sort((a, b) => b.rowCount - a.rowCount);
}

export function extractRowsAtJsonPath(root, targetPath) {
  let current = root;
  if (targetPath && targetPath !== '$') {
    const segments = targetPath.split('.');
    for (const seg of segments) {
      if (current && typeof current === 'object' && !Array.isArray(current)) {
        current = current[seg];
      } else {
        current = undefined;
        break;
      }
    }
  }

  if (Array.isArray(current)) {
    return current.map((item) => {
      if (item !== null && typeof item === 'object' && !Array.isArray(item)) {
        return flattenRecord(item);
      }
      return { Value: item };
    });
  }

  if (current !== null && typeof current === 'object') {
    return [flattenRecord(current)];
  }

  return [];
}

export function parseNumericValue(raw) {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const cleaned = trimmed.replace(/^[$€£¥]\s*/, '').replace(/,/g, '').replace(/%$/, '');
  if (!/^[-+]?\d*\.?\d+(e[-+]?\d+)?$/i.test(cleaned)) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function isLikelyDateString(val) {
  if (typeof val !== 'string') return false;
  if (val.length < 6 || val.length > 32) return false;
  if (/^\d{4}-\d{2}(-\d{2})?/.test(val)) return true;
  if (/^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(val)) return true;
  return false;
}

function detectCsvDelimiter(firstLine) {
  const candidates = [',', '\t', ';', '|'];
  let best = ',';
  let bestCount = 0;
  for (const delim of candidates) {
    let count = 0;
    let inQuotes = false;
    for (let i = 0; i < firstLine.length; i++) {
      const ch = firstLine[i];
      if (ch === '"') inQuotes = !inQuotes;
      else if (ch === delim && !inQuotes) count++;
    }
    if (count > bestCount) {
      bestCount = count;
      best = delim;
    }
  }
  return best;
}

export function parseCsvText(text) {
  const cleaned = text.replace(/^\uFEFF/, '').trim();
  if (!cleaned) return [];

  const firstNewline = cleaned.search(/\r?\n/);
  const headerLine = firstNewline === -1 ? cleaned : cleaned.slice(0, firstNewline);
  const delimiter = detectCsvDelimiter(headerLine);

  const records = [];
  let currentRow = [];
  let currentVal = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentVal += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentVal += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      currentRow.push(currentVal.trim());
      currentVal = '';
    } else if (ch === '\r' && next === '\n') {
      currentRow.push(currentVal.trim());
      if (currentRow.some((cell) => cell !== '')) records.push(currentRow);
      currentRow = [];
      currentVal = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      currentRow.push(currentVal.trim());
      if (currentRow.some((cell) => cell !== '')) records.push(currentRow);
      currentRow = [];
      currentVal = '';
    } else {
      currentVal += ch;
    }
  }

  currentRow.push(currentVal.trim());
  if (currentRow.some((cell) => cell !== '')) {
    records.push(currentRow);
  }

  if (records.length < 2) return [];

  const rawHeaders = records[0].map((h, idx) => h || `Column_${idx + 1}`);
  const seenHeaders = new Map();
  const headers = rawHeaders.map((h) => {
    const count = seenHeaders.get(h) || 0;
    seenHeaders.set(h, count + 1);
    return count === 0 ? h : `${h}_${count + 1}`;
  });

  const rows = [];
  for (let r = 1; r < records.length; r++) {
    const line = records[r];
    const obj = {};
    for (let c = 0; c < headers.length; c++) {
      const raw = line[c] ?? '';
      if (raw === '') {
        obj[headers[c]] = '';
      } else if (raw.toLowerCase() === 'true') {
        obj[headers[c]] = true;
      } else if (raw.toLowerCase() === 'false') {
        obj[headers[c]] = false;
      } else {
        const num = !isLikelyDateString(raw) ? parseNumericValue(raw) : null;
        obj[headers[c]] = num !== null ? num : raw;
      }
    }
    rows.push(obj);
  }

  return rows;
}

function base64ToUint8Array(base64) {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

export function parseXlsxBytes(bytes, requestedSheet) {
  const workbook = XLSX.read(bytes, { type: 'array', cellDates: true });
  const sheetNames = workbook.SheetNames;
  if (sheetNames.length === 0) {
    throw new Error('The Excel workbook contains no sheets.');
  }
  const activeSheet =
    requestedSheet && sheetNames.includes(requestedSheet) ? requestedSheet : sheetNames[0];
  const worksheet = workbook.Sheets[activeSheet];
  const rawRows = XLSX.utils.sheet_to_json(worksheet, {
    defval: '',
    raw: false,
  });

  const rows = rawRows.map((r) => {
    const out = {};
    for (const [k, v] of Object.entries(r)) {
      const num = parseNumericValue(v);
      out[k] = num !== null && typeof v === 'string' && !isLikelyDateString(v) ? num : v;
    }
    return out;
  });

  return { sheetNames, activeSheet, rows };
}

export function parseXlsxBase64(base64, requestedSheet) {
  return parseXlsxBytes(base64ToUint8Array(base64), requestedSheet);
}

export function inferSchema(rows) {
  if (rows.length === 0) return [];

  const columnNames = [];
  const seenCols = new Set();
  const sampleLimit = Math.min(rows.length, 250);
  for (let i = 0; i < sampleLimit; i++) {
    for (const key of Object.keys(rows[i])) {
      if (!seenCols.has(key)) {
        seenCols.add(key);
        columnNames.push(key);
      }
    }
  }

  return columnNames.map((name) => {
    let nonNull = 0;
    let numCount = 0;
    let dateCount = 0;
    let boolCount = 0;
    let minNumber = Infinity;
    let maxNumber = -Infinity;
    const distinctSet = new Set();

    for (let i = 0; i < rows.length; i++) {
      const val = rows[i][name];
      if (val === null || val === undefined || val === '') {
        continue;
      }
      nonNull++;
      const str = String(val).trim();
      if (distinctSet.size < 600) {
        distinctSet.add(str);
      }

      if (typeof val === 'boolean' || str.toLowerCase() === 'true' || str.toLowerCase() === 'false') {
        boolCount++;
      } else {
        const parsedNum = parseNumericValue(val);
        if (parsedNum !== null) {
          numCount++;
          if (parsedNum < minNumber) minNumber = parsedNum;
          if (parsedNum > maxNumber) maxNumber = parsedNum;
        } else if (isLikelyDateString(str)) {
          dateCount++;
        }
      }
    }

    let type = 'string';
    if (nonNull > 0) {
      if (numCount / nonNull >= 0.85) {
        type = 'number';
      } else if (boolCount / nonNull >= 0.9) {
        type = 'boolean';
      } else if (dateCount / nonNull >= 0.8) {
        type = 'date';
      }
    }

    const distinctValues = Array.from(distinctSet).sort((a, b) => {
      if (type === 'number') {
        const na = parseNumericValue(a) ?? 0;
        const nb = parseNumericValue(b) ?? 0;
        return na - nb;
      }
      return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
    });

    return {
      name,
      type,
      distinctCount: distinctSet.size,
      nullCount: rows.length - nonNull,
      distinctValues,
      minNumber: type === 'number' && Number.isFinite(minNumber) ? minNumber : null,
      maxNumber: type === 'number' && Number.isFinite(maxNumber) ? maxNumber : null,
    };
  });
}

export function buildDatasetFromPayload({
  sourceUrl,
  sourceName,
  format,
  isBinary,
  base64,
  text,
  jsonObject,
  sheetName,
  jsonPath,
  optionSetLookup,
}) {
  if (format === 'xlsx' && isBinary && base64) {
    const { sheetNames, activeSheet, rows } = parseXlsxBase64(base64, sheetName);
    if (rows.length === 0) {
      throw new Error(`Sheet "${activeSheet}" has no data rows.`);
    }
    return {
      sourceUrl,
      sourceName,
      format: 'xlsx',
      rows,
      fields: inferSchema(rows),
      sheetNames,
      activeSheet,
      jsonCandidates: [],
      activeJsonPath: '',
      dhis2DimensionMap: null,
      rawPayload: { isBinary: true, base64 },
      loadedAt: new Date().toISOString(),
    };
  }

  if (format === 'json' || jsonObject !== undefined) {
    let parsed = jsonObject;
    if (parsed === undefined) {
      try {
        parsed = JSON.parse(text ?? '');
      } catch {
        throw new Error('Response is not valid JSON.');
      }
    }

    // Native DHIS2 Analytics JSON format ({ headers, metaData, rows })
    if (isDhis2AnalyticsPayload(parsed)) {
      const { rows, dimensionUidToColumn } = parseDhis2AnalyticsPayload(parsed, optionSetLookup);
      return {
        sourceUrl,
        sourceName,
        format: 'dhis2',
        rows,
        fields: inferSchema(rows),
        sheetNames: [],
        activeSheet: '',
        jsonCandidates: [],
        activeJsonPath: '',
        dhis2DimensionMap: dimensionUidToColumn,
        rawPayload: { isBinary: false, text: text ?? '', jsonParsed: parsed },
        loadedAt: new Date().toISOString(),
      };
    }

    const candidates = discoverJsonArrayCandidates(parsed);
    const activePath =
      jsonPath && candidates.some((c) => c.path === jsonPath)
        ? jsonPath
        : candidates[0]?.path || '$';
    const rows = extractRowsAtJsonPath(parsed, activePath);
    if (rows.length === 0) {
      throw new Error('No tabular rows found in the JSON response.');
    }
    return {
      sourceUrl,
      sourceName,
      format: 'json',
      rows,
      fields: inferSchema(rows),
      sheetNames: [],
      activeSheet: '',
      jsonCandidates: candidates,
      activeJsonPath: activePath,
      dhis2DimensionMap: null,
      rawPayload: { isBinary: false, text: text ?? '', jsonParsed: parsed },
      loadedAt: new Date().toISOString(),
    };
  }

  const rows = parseCsvText(text ?? '');
  if (rows.length === 0) {
    throw new Error('No tabular rows could be parsed from the CSV text.');
  }
  return {
    sourceUrl,
    sourceName,
    format: 'csv',
    rows,
    fields: inferSchema(rows),
    sheetNames: [],
    activeSheet: '',
    jsonCandidates: [],
    activeJsonPath: '',
    dhis2DimensionMap: null,
    rawPayload: { isBinary: false, text: text ?? '' },
    loadedAt: new Date().toISOString(),
  };
}
