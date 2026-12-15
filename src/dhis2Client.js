/**
 * Plain-JS DHIS2 App Shell Client
 * Supports:
 *  1) Native DHIS2 App Shell runtime (same-origin session cookie when installed inside DHIS2)
 *  2) Live external DHIS2 instance testing via server proxy (/api/dhis2/proxy)
 *  3) Listing all Event-type Visualizations from DHIS2 favorites (/api/eventVisualizations + legacy fallback)
 *  4) Translating a DHIS2 Event Visualization favorite into Event Analytics Query / Aggregate requests
 */

const RELATIVE_PERIOD_MAP = {
  thisDay: 'TODAY',
  yesterday: 'YESTERDAY',
  last3Days: 'LAST_3_DAYS',
  last7Days: 'LAST_7_DAYS',
  last14Days: 'LAST_14_DAYS',
  last30Days: 'LAST_30_DAYS',
  last60Days: 'LAST_60_DAYS',
  last90Days: 'LAST_90_DAYS',
  last180Days: 'LAST_180_DAYS',
  thisWeek: 'THIS_WEEK',
  lastWeek: 'LAST_WEEK',
  last4Weeks: 'LAST_4_WEEKS',
  last12Weeks: 'LAST_12_WEEKS',
  last52Weeks: 'LAST_52_WEEKS',
  thisMonth: 'THIS_MONTH',
  lastMonth: 'LAST_MONTH',
  monthsThisYear: 'MONTHS_THIS_YEAR',
  monthsLastYear: 'MONTHS_LAST_YEAR',
  last3Months: 'LAST_3_MONTHS',
  last6Months: 'LAST_6_MONTHS',
  last12Months: 'LAST_12_MONTHS',
  thisBimonth: 'THIS_BIMONTH',
  lastBimonth: 'LAST_BIMONTH',
  last6Bimonths: 'LAST_6_BIMONTHS',
  thisQuarter: 'THIS_QUARTER',
  lastQuarter: 'LAST_QUARTER',
  quartersThisYear: 'QUARTERS_THIS_YEAR',
  quartersLastYear: 'QUARTERS_LAST_YEAR',
  last4Quarters: 'LAST_4_QUARTERS',
  thisSixMonth: 'THIS_SIX_MONTH',
  lastSixMonth: 'LAST_SIX_MONTH',
  last2SixMonths: 'LAST_2_SIXMONTHS',
  thisYear: 'THIS_YEAR',
  lastYear: 'LAST_YEAR',
  last5Years: 'LAST_5_YEARS',
  last10Years: 'LAST_10_YEARS',
  thisFinancialYear: 'THIS_FINANCIAL_YEAR',
  lastFinancialYear: 'LAST_FINANCIAL_YEAR',
  last5FinancialYears: 'LAST_5_FINANCIAL_YEARS',
};

export function normalizeBaseUrl(rawUrl) {
  return String(rawUrl || '')
    .trim()
    .replace(/\/+$/, '');
}

/**
 * Detect whether the app is currently hosted inside a live DHIS2 instance
 * (e.g. /api/apps/pivotsheet-dhis2/index.html) by checking manifest.webapp and /api/me.
 */
export async function detectNativeDhis2Host() {
  const candidateBases = [];

  try {
    const manifestRes = await fetch('./manifest.webapp', { credentials: 'include' });
    if (manifestRes.ok) {
      const manifest = await manifestRes.json();
      const href = manifest?.activities?.dhis?.href;
      if (href && href !== '*') {
        candidateBases.push(normalizeBaseUrl(new URL(href, window.location.href).toString()));
      }
    }
  } catch {
    // ignore
  }

  // Standard DHIS2 App path is <base>/api/apps/<app-slug>/index.html -> base is ../../..
  const pathname = window.location.pathname;
  const appsIdx = pathname.indexOf('/api/apps/');
  if (appsIdx >= 0) {
    candidateBases.push(`${window.location.origin}${pathname.slice(0, appsIdx)}`);
  }

  for (const base of candidateBases) {
    try {
      const res = await fetch(`${base}/api/me.json?fields=id,displayName,username`, {
        credentials: 'include',
        headers: { Accept: 'application/json' },
      });
      if (res.ok) {
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (ct.includes('json')) {
          const me = await res.json();
          if (me && me.id) {
            return { detected: true, baseUrl: base, me };
          }
        }
      }
    } catch {
      // not hosted inside DHIS2
    }
  }

  return { detected: false, baseUrl: '', me: null };
}

export async function fetchServerEnvConfig() {
  try {
    const res = await fetch('/api/dhis2/env-config');
    if (!res.ok) return { configured: false, baseUrl: '', authMode: 'none' };
    return await res.json();
  } catch {
    return { configured: false, baseUrl: '', authMode: 'none' };
  }
}

/**
 * Perform an authenticated GET request against the connected DHIS2 instance.
 * Automatically uses direct same-origin session cookies inside DHIS2, or our
 * Express CORS proxy (/api/dhis2/proxy) when testing externally.
 */
export async function dhis2Get(conn, endpoint) {
  if (!conn || !conn.baseUrl) {
    throw new Error('Not connected to a DHIS2 instance.');
  }
  const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;

  if (conn.transport === 'native') {
    const fullUrl = `${normalizeBaseUrl(conn.baseUrl)}${cleanEndpoint}`;
    const res = await fetch(fullUrl, {
      method: 'GET',
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      let msg = `DHIS2 HTTP ${res.status}`;
      try {
        const errJson = await res.json();
        if (errJson?.message) msg = errJson.message;
      } catch {
        // ignore
      }
      const error = new Error(msg);
      error.status = res.status;
      throw error;
    }
    const data = await res.json();
    return { data, resolvedUrl: fullUrl };
  }

  const proxyRes = await fetch('/api/dhis2/proxy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      baseUrl: conn.baseUrl,
      endpoint: cleanEndpoint,
      authType: conn.authType || 'none',
      username: conn.username || '',
      password: conn.password || '',
      apiToken: conn.apiToken || '',
    }),
  });

  const payload = await proxyRes.json();
  if (!proxyRes.ok || !payload.ok) {
    const error = new Error(payload.error || `DHIS2 proxy returned HTTP ${proxyRes.status}`);
    error.status = payload.status || proxyRes.status;
    throw error;
  }

  return {
    data: payload.data,
    text: payload.text,
    resolvedUrl: payload.resolvedUrl || `${normalizeBaseUrl(conn.baseUrl)}${cleanEndpoint}`,
  };
}

/**
 * Connect to a live DHIS2 instance and fetch system metadata, active user profile,
 * and the native DHIS2 Apps Menu (/dhis-web-commons/menu/getModules.action + /api/apps fallback).
 */
export async function connectDhis2Instance(conn) {
  const [meRes, sysRes, modulesRes, appsRes] = await Promise.all([
    dhis2Get(
      conn,
      '/api/me.json?fields=id,name,displayName,username,email,organisationUnits[id,displayName]'
    ),
    dhis2Get(
      conn,
      '/api/system/info.json?fields=systemName,version,revision,contextPath,instanceBaseUrl'
    ).catch(() => ({ data: { systemName: 'DHIS2', version: '' } })),
    dhis2Get(conn, '/dhis-web-commons/menu/getModules.action').catch(() => ({ data: null })),
    dhis2Get(conn, '/api/apps').catch(() => ({ data: [] })),
  ]);

  const base = normalizeBaseUrl(conn.baseUrl);
  const resolveUrl = (raw) => {
    if (!raw || typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (trimmed.startsWith('/')) {
      try {
        const u = new URL(base);
        // Handle DHIS2 instances mounted on subpaths like /stable-2-41-3
        const basePath = u.pathname.replace(/\/+$/, '');
        if (basePath && !trimmed.startsWith(`${basePath}/`)) {
          return `${u.origin}${basePath}${trimmed}`;
        }
        return `${u.origin}${trimmed}`;
      } catch {
        return '';
      }
    }
    if (trimmed.startsWith('../')) {
      try {
        return new URL(trimmed, `${base}/dhis-web-commons/menu/`).toString();
      } catch {
        return '';
      }
    }
    return `${base}/${trimmed.replace(/^\/+/, '')}`;
  };

  const normalizedApps = [];
  const seenKeys = new Set();

  // 1) Native DHIS2 menu modules (includes all core apps + installed custom apps with display names & icons)
  const nativeModules = Array.isArray(modulesRes?.data?.modules) ? modulesRes.data.modules : [];
  for (const mod of nativeModules) {
    const name = String(mod?.displayName || mod?.name || '').trim();
    const launchUrl = resolveUrl(mod?.defaultAction);
    if (!name || !launchUrl || !/^https?:\/\//i.test(launchUrl)) continue;
    const key = name.toLowerCase();
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    normalizedApps.push({
      name,
      launchUrl,
      iconUrl: resolveUrl(mod?.icon),
      namespace: mod?.namespace || '',
    });
  }

  // 2) Merge /api/apps entries if any custom apps were not returned by getModules.action
  const appsRaw = Array.isArray(appsRes?.data) ? appsRes.data : [];
  for (const app of appsRaw) {
    const name = String(app?.name || app?.short_name || '').trim();
    const launchUrl = resolveUrl(app?.launchUrl || app?.launch_path);
    if (!name || !launchUrl || !/^https?:\/\//i.test(launchUrl)) continue;
    const key = name.toLowerCase();
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    const rawIcon = app?.icons?.['48'] || app?.icons?.['128'] || app?.icons?.['16'] || '';
    const iconUrl =
      rawIcon && app?.baseUrl
        ? resolveUrl(`${String(app.baseUrl).replace(/\/+$/, '')}/${rawIcon.replace(/^\/+/, '')}`)
        : resolveUrl(rawIcon);
    normalizedApps.push({
      name,
      launchUrl,
      iconUrl,
      namespace: app?.key || '',
    });
  }

  return {
    me: meRes.data,
    systemInfo: sysRes.data || { systemName: 'DHIS2', version: '' },
    apps: normalizedApps,
  };
}

/**
 * List all Event-type visualizations from the DHIS2 favorites API.
 * Uses /api/eventVisualizations.json (DHIS2 2.38+) with automatic fallback to
 * /api/eventReports.json & /api/eventCharts.json on older DHIS2 servers.
 */
export async function fetchEventVisualizationFavorites(conn, { outputTypeOnly = 'EVENT' } = {}) {
  const fields =
    'id,name,displayName,type,outputType,program[id,displayName,programType],programStage[id,displayName],lastUpdated,createdBy[displayName],description';

  const filterParam =
    outputTypeOnly && outputTypeOnly !== 'ALL'
      ? `&filter=outputType:eq:${encodeURIComponent(outputTypeOnly)}`
      : '';

  const primaryEndpoint = `/api/eventVisualizations.json?paging=false${filterParam}&fields=${encodeURIComponent(
    fields
  )}`;

  try {
    const res = await dhis2Get(conn, primaryEndpoint);
    const list = Array.isArray(res.data?.eventVisualizations) ? res.data.eventVisualizations : [];
    const normalized = list.map((item) => ({
      ...item,
      _resource: 'eventVisualizations',
      displayName: item.displayName || item.name || item.id,
      type: item.type || 'PIVOT_TABLE',
      outputType: item.outputType || 'EVENT',
    }));
    normalized.sort((a, b) => (b.lastUpdated || '').localeCompare(a.lastUpdated || ''));
    return {
      favorites: normalized,
      apiEndpoint: primaryEndpoint,
      resolvedUrl: res.resolvedUrl,
      sourceResource: 'eventVisualizations',
    };
  } catch (err) {
    // Fallback for DHIS2 < 2.38 where eventVisualizations doesn't exist
    if (err.status !== 404) {
      throw err;
    }

    const legacyFields =
      'id,name,displayName,type,outputType,program[id,displayName],programStage[id,displayName],lastUpdated,createdBy[displayName]';
    const reportsEndpoint = `/api/eventReports.json?paging=false${filterParam}&fields=${encodeURIComponent(
      legacyFields
    )}`;
    const chartsEndpoint = `/api/eventCharts.json?paging=false${filterParam}&fields=${encodeURIComponent(
      legacyFields
    )}`;

    const [repRes, chRes] = await Promise.all([
      dhis2Get(conn, reportsEndpoint).catch(() => ({ data: { eventReports: [] }, resolvedUrl: '' })),
      dhis2Get(conn, chartsEndpoint).catch(() => ({ data: { eventCharts: [] }, resolvedUrl: '' })),
    ]);

    const reports = (repRes.data?.eventReports || []).map((item) => ({
      ...item,
      _resource: 'eventReports',
      displayName: item.displayName || item.name || item.id,
      type: item.type || 'PIVOT_TABLE',
      outputType: item.outputType || 'EVENT',
    }));
    const charts = (chRes.data?.eventCharts || []).map((item) => ({
      ...item,
      _resource: 'eventCharts',
      displayName: item.displayName || item.name || item.id,
      type: item.type || 'COLUMN',
      outputType: item.outputType || 'EVENT',
    }));

    const combined = [...reports, ...charts].sort((a, b) =>
      (b.lastUpdated || '').localeCompare(a.lastUpdated || '')
    );

    return {
      favorites: combined,
      apiEndpoint: reportsEndpoint,
      resolvedUrl: repRes.resolvedUrl || `${normalizeBaseUrl(conn.baseUrl)}${reportsEndpoint}`,
      sourceResource: 'eventReports+eventCharts',
    };
  }
}

/**
 * Fetch the full metadata blueprint for a specific DHIS2 event favorite.
 */
export async function fetchEventVisualizationDetail(conn, favoriteId, resource = 'eventVisualizations') {
  const fields = [
    'id',
    'name',
    'displayName',
    'type',
    'outputType',
    'startDate',
    'endDate',
    'timeField',
    'orgUnitField',
    'aggregationType',
    'program[id,displayName]',
    'programStage[id,displayName]',
    'value[id,displayName]',
    'relativePeriods',
    'columns[dimension,filter,program[id],programStage[id],items[id,displayName,name]]',
    'rows[dimension,filter,program[id],programStage[id],items[id,displayName,name]]',
    'filters[dimension,filter,program[id],programStage[id],items[id,displayName,name]]',
    'dataElementDimensions[filter,dataElement[id,displayName,optionSet[id]]]',
    'attributeDimensions[filter,attribute[id,displayName,optionSet[id]]]',
    'programIndicatorDimensions[filter,programIndicator[id,displayName]]',
  ].join(',');

  const safeResource =
    resource === 'eventReports' || resource === 'eventCharts' ? resource : 'eventVisualizations';
  const endpoint = `/api/${safeResource}/${encodeURIComponent(favoriteId)}.json?fields=${encodeURIComponent(
    fields
  )}`;

  const res = await dhis2Get(conn, endpoint);
  return {
    favorite: { ...res.data, _resource: safeResource },
    endpoint,
    resolvedUrl: res.resolvedUrl,
  };
}

// Per-server in-memory cache for OptionSet metadata (cleared when switching/disconnecting)
const optionSetCacheByHost = new Map();

export function clearDhis2MetadataCache(baseUrl = '') {
  if (baseUrl) {
    optionSetCacheByHost.delete(normalizeBaseUrl(baseUrl));
  } else {
    optionSetCacheByHost.clear();
  }
}

function getHostOptionCache(baseUrl) {
  const key = normalizeBaseUrl(baseUrl);
  if (!optionSetCacheByHost.has(key)) {
    optionSetCacheByHost.set(key, {
      optionSets: new Map(), // optionSetId -> Array<{ id, code, name }>
      fieldToOptionSet: new Map(), // bare de/tea UID -> optionSetId | null
    });
  }
  return optionSetCacheByHost.get(key);
}

const SYSTEM_ANALYTICS_HEADERS = new Set([
  'psi',
  'ps',
  'event',
  'eventdate',
  'enrollment',
  'enrollmentdate',
  'incidentdate',
  'scheduleddate',
  'occurreddate',
  'storedby',
  'createdbydisplayname',
  'lastupdatedbydisplayname',
  'lastupdated',
  'geometry',
  'longitude',
  'latitude',
  'ou',
  'ouname',
  'ounamehierarchy',
  'oucode',
  'programstatus',
  'eventstatus',
  'pe',
  'dx',
  'co',
  'value',
  'numerator',
  'denominator',
  'tei',
  'pi',
]);

function isDhis2Uid(str) {
  return typeof str === 'string' && /^[A-Za-z][A-Za-z0-9]{10}$/.test(str);
}

function chunkArray(arr, size = 50) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
}

/**
 * Resolve OptionSet options (code & displayName) for all Tracked Entity Attributes
 * and Data Elements present in a DHIS2 Event Analytics payload.
 * Returns a lookup map keyed by header name (both full "stage.uid" and bare "uid"):
 *   { [headerKey]: { optionSetId, byCode: { [code]: { label, code } }, byId: { [id]: { label, code } } } }
 */
export async function fetchOptionSetsForAnalyticsPayload(conn, analyticsPayload, favorite = null) {
  if (!conn?.baseUrl || !Array.isArray(analyticsPayload?.headers)) {
    return {};
  }

  const cache = getHostOptionCache(conn.baseUrl);
  const headers = analyticsPayload.headers;
  const headerFieldMap = new Map(); // header.name -> { bareUid, optionSetId }

  // 1) Collect known optionSet IDs from favorite metadata (dataElementDimensions / attributeDimensions)
  if (favorite) {
    for (const d of favorite.dataElementDimensions || []) {
      const deId = d?.dataElement?.id;
      const osId = d?.dataElement?.optionSet?.id;
      if (deId && osId) cache.fieldToOptionSet.set(deId, osId);
    }
    for (const a of favorite.attributeDimensions || []) {
      const attrId = a?.attribute?.id;
      const osId = a?.attribute?.optionSet?.id;
      if (attrId && osId) cache.fieldToOptionSet.set(attrId, osId);
    }
  }

  // 2) Inspect analytics headers for direct optionSet IDs and candidate DE/TEA UIDs
  const optionSetIdsToFetch = new Set();
  const unknownFieldUids = new Set();

  for (const h of headers) {
    if (!h || typeof h.name !== 'string') continue;
    const rawName = h.name;
    const bareUid = rawName.includes('.') ? rawName.split('.').pop() : rawName;
    if (!bareUid || SYSTEM_ANALYTICS_HEADERS.has(bareUid.toLowerCase())) continue;

    let osId = typeof h.optionSet === 'string' && h.optionSet ? h.optionSet : null;
    if (osId) {
      cache.fieldToOptionSet.set(bareUid, osId);
    } else if (cache.fieldToOptionSet.has(bareUid)) {
      osId = cache.fieldToOptionSet.get(bareUid);
    } else if (isDhis2Uid(bareUid)) {
      unknownFieldUids.add(bareUid);
    }

    headerFieldMap.set(rawName, { bareUid, optionSetId: osId });
    if (osId && !cache.optionSets.has(osId)) {
      optionSetIdsToFetch.add(osId);
    }
  }

  // 3) For any DE/TEA header UIDs without an inline header.optionSet, query DEs & TEAs in chunks
  if (unknownFieldUids.size > 0) {
    const uidList = Array.from(unknownFieldUids);
    const chunks = chunkArray(uidList, 50);

    await Promise.all(
      chunks.map(async (chunk) => {
        const filterVal = `[${chunk.join(',')}]`;
        const [deRes, teaRes] = await Promise.all([
          dhis2Get(
            conn,
            `/api/dataElements.json?paging=false&filter=id:in:${encodeURIComponent(
              filterVal
            )}&fields=${encodeURIComponent('id,optionSet[id,options[id,code,name,displayName]]')}`
          ).catch(() => ({ data: { dataElements: [] } })),
          dhis2Get(
            conn,
            `/api/trackedEntityAttributes.json?paging=false&filter=id:in:${encodeURIComponent(
              filterVal
            )}&fields=${encodeURIComponent('id,optionSet[id,options[id,code,name,displayName]]')}`
          ).catch(() => ({ data: { trackedEntityAttributes: [] } })),
        ]);

        const matchedIds = new Set();
        const processItems = (items) => {
          for (const item of items || []) {
            if (!item?.id) continue;
            matchedIds.add(item.id);
            const os = item.optionSet;
            if (os?.id) {
              cache.fieldToOptionSet.set(item.id, os.id);
              if (Array.isArray(os.options) && os.options.length > 0) {
                cache.optionSets.set(
                  os.id,
                  os.options.map((o) => ({
                    id: o.id || '',
                    code: o.code ?? '',
                    name: o.displayName || o.name || '',
                  }))
                );
              } else if (!cache.optionSets.has(os.id)) {
                optionSetIdsToFetch.add(os.id);
              }
            } else {
              cache.fieldToOptionSet.set(item.id, null);
            }
          }
        };

        processItems(deRes?.data?.dataElements);
        processItems(teaRes?.data?.trackedEntityAttributes);

        for (const uid of chunk) {
          if (!matchedIds.has(uid) && !cache.fieldToOptionSet.has(uid)) {
            cache.fieldToOptionSet.set(uid, null);
          }
        }
      })
    );
  }

  // 4) Fetch any remaining OptionSets whose options haven't been loaded yet
  const pendingOsIds = Array.from(optionSetIdsToFetch).filter((id) => !cache.optionSets.has(id));
  if (pendingOsIds.length > 0) {
    const chunks = chunkArray(pendingOsIds, 40);
    await Promise.all(
      chunks.map(async (chunk) => {
        const filterVal = `[${chunk.join(',')}]`;
        const res = await dhis2Get(
          conn,
          `/api/optionSets.json?paging=false&filter=id:in:${encodeURIComponent(
            filterVal
          )}&fields=${encodeURIComponent('id,options[id,code,name,displayName]')}`
        ).catch(() => ({ data: { optionSets: [] } }));

        for (const os of res?.data?.optionSets || []) {
          if (!os?.id) continue;
          cache.optionSets.set(
            os.id,
            (os.options || []).map((o) => ({
              id: o.id || '',
              code: o.code ?? '',
              name: o.displayName || o.name || '',
            }))
          );
        }
      })
    );
  }

  // 5) Build fast per-header lookup dictionary for parseDhis2AnalyticsPayload
  const headerOptionMap = {};
  for (const [headerName, info] of headerFieldMap.entries()) {
    const osId = info.optionSetId || cache.fieldToOptionSet.get(info.bareUid) || null;
    if (!osId) continue;
    const options = cache.optionSets.get(osId);
    if (!Array.isArray(options) || options.length === 0) continue;

    const byCode = {};
    const byCodeLower = {};
    const byId = {};
    for (const opt of options) {
      const label = String(opt.name || '').trim();
      const code = String(opt.code ?? '').trim();
      if (!label && !code) continue;
      const entry = { label: label || code, code };
      if (code) {
        byCode[code] = entry;
        byCodeLower[code.toLowerCase()] = entry;
      }
      if (opt.id) {
        byId[opt.id] = entry;
      }
    }

    const spec = { optionSetId: osId, byCode, byCodeLower, byId };
    headerOptionMap[headerName] = spec;
    if (info.bareUid && !headerOptionMap[info.bareUid]) {
      headerOptionMap[info.bareUid] = spec;
    }
  }

  return headerOptionMap;
}

function extractRelativePeriodsList(relativePeriodsObj) {
  if (!relativePeriodsObj || typeof relativePeriodsObj !== 'object') return [];
  const codes = [];
  for (const [key, enabled] of Object.entries(relativePeriodsObj)) {
    if (enabled === true && RELATIVE_PERIOD_MAP[key]) {
      codes.push(RELATIVE_PERIOD_MAP[key]);
    }
  }
  return codes;
}

function formatDimensionParam(dimObj, fallbackStageId, relativePeriodCodes) {
  if (!dimObj || !dimObj.dimension) return null;
  let dimKey = dimObj.dimension;

  // Skip synthetic DHIS2 metadata-only columns in aggregate mode when empty
  const items = Array.isArray(dimObj.items)
    ? dimObj.items.map((it) => it?.id).filter(Boolean)
    : [];

  if (dimKey === 'pe') {
    const peItems = items.length > 0 ? items : relativePeriodCodes;
    if (peItems.length === 0) return null;
    return `pe:${peItems.join(';')}`;
  }

  if (dimKey === 'ou') {
    const ouItems = items.length > 0 ? items : ['USER_ORGUNIT'];
    return `ou:${ouItems.join(';')}`;
  }

  // Event data elements / attributes
  const stageId = dimObj.programStage?.id || '';
  if (
    stageId &&
    fallbackStageId &&
    stageId !== fallbackStageId &&
    !dimKey.includes('.') &&
    !['eventDate', 'enrollmentDate', 'incidentDate', 'ouname', 'oucode', 'eventstatus'].includes(dimKey)
  ) {
    dimKey = `${stageId}.${dimKey}`;
  }

  if (items.length > 0) {
    return `${dimKey}:${items.join(';')}`;
  }
  if (dimObj.filter && typeof dimObj.filter === 'string') {
    return `${dimKey}:${dimObj.filter}`;
  }
  return dimKey;
}

/**
 * Construct the live DHIS2 Event Analytics API endpoint from a saved favorite.
 * mode: 'auto' | 'aggregate' | 'query'
 */
export function buildEventAnalyticsEndpoint(favorite, mode = 'auto') {
  let programId = favorite?.program?.id || '';
  let stageId = favorite?.programStage?.id || '';

  const allDims = [
    ...(favorite?.columns || []),
    ...(favorite?.rows || []),
    ...(favorite?.filters || []),
  ];

  // Multi-program favorites may define program on the dimension instead of root
  if (!programId) {
    for (const d of allDims) {
      if (d?.program?.id) {
        programId = d.program.id;
        if (!stageId && d?.programStage?.id) stageId = d.programStage.id;
        break;
      }
    }
  }

  if (!programId) {
    throw new Error(
      'This DHIS2 favorite does not specify a Program ID, so Event Analytics cannot be queried.'
    );
  }

  const effectiveMode =
    mode === 'query' || mode === 'aggregate'
      ? mode
      : favorite.type === 'LINE_LIST'
      ? 'query'
      : 'aggregate';

  const relPeriods = extractRelativePeriodsList(favorite.relativePeriods);
  const params = [];

  if (stageId) {
    params.push(`stage=${encodeURIComponent(stageId)}`);
  }

  if (favorite.startDate && favorite.endDate) {
    params.push(`startDate=${encodeURIComponent(String(favorite.startDate).slice(0, 10))}`);
    params.push(`endDate=${encodeURIComponent(String(favorite.endDate).slice(0, 10))}`);
  }

  const dimensionParams = [];
  const filterParams = [];
  const seenDims = new Set();

  const pushDim = (dimObj, targetList) => {
    const formatted = formatDimensionParam(dimObj, stageId, relPeriods);
    if (!formatted) return;
    // Skip non-analytics pseudo dimensions like eventDate in aggregate mode
    const rawDim = formatted.split(':')[0];
    if (
      effectiveMode === 'aggregate' &&
      ['eventDate', 'enrollmentDate', 'incidentDate', 'scheduledDate', 'ouname', 'oucode', 'eventstatus', 'programstatus', 'lastupdated'].includes(
        rawDim
      )
    ) {
      return;
    }
    if (seenDims.has(formatted)) return;
    seenDims.add(formatted);
    targetList.push(formatted);
  };

  for (const col of favorite.columns || []) pushDim(col, dimensionParams);
  for (const row of favorite.rows || []) pushDim(row, dimensionParams);
  for (const flt of favorite.filters || []) {
    if (effectiveMode === 'query') {
      // In query mode, keeping filter dims as dimensions/filters restricts rows cleanly
      pushDim(flt, dimensionParams);
    } else {
      pushDim(flt, filterParams);
    }
  }

  // Ensure at least one period or date range exists so DHIS2 analytics doesn't reject the query
  const hasPe =
    dimensionParams.some((d) => d.startsWith('pe:')) ||
    filterParams.some((d) => d.startsWith('pe:')) ||
    (favorite.startDate && favorite.endDate);
  if (!hasPe) {
    const fallbackPe = relPeriods.length > 0 ? relPeriods.join(';') : 'LAST_12_MONTHS';
    if (effectiveMode === 'query') dimensionParams.push(`pe:${fallbackPe}`);
    else filterParams.push(`pe:${fallbackPe}`);
  }

  // Ensure orgUnit dimension exists
  const hasOu =
    dimensionParams.some((d) => d.startsWith('ou:')) ||
    filterParams.some((d) => d.startsWith('ou:'));
  if (!hasOu) {
    dimensionParams.push('ou:USER_ORGUNIT');
  }

  for (const d of dimensionParams) {
    params.push(`dimension=${encodeURIComponent(d)}`);
  }
  for (const f of filterParams) {
    params.push(`filter=${encodeURIComponent(f)}`);
  }

  if (favorite.outputType) {
    params.push(`outputType=${encodeURIComponent(favorite.outputType)}`);
  } else {
    params.push('outputType=EVENT');
  }

  if (effectiveMode === 'aggregate') {
    if (favorite.value?.id) {
      params.push(`value=${encodeURIComponent(favorite.value.id)}`);
    }
    if (favorite.aggregationType && favorite.aggregationType !== 'DEFAULT') {
      params.push(`aggregationType=${encodeURIComponent(favorite.aggregationType)}`);
    }
    params.push('displayProperty=NAME');
    return {
      mode: 'aggregate',
      endpoint: `/api/analytics/events/aggregate/${encodeURIComponent(programId)}.json?${params.join('&')}`,
    };
  }

  params.push('displayProperty=NAME');
  params.push('pageSize=1000');
  params.push('page=1');
  return {
    mode: 'query',
    endpoint: `/api/analytics/events/query/${encodeURIComponent(programId)}.json?${params.join('&')}`,
  };
}

/**
 * Map a DHIS2 Event Visualization favorite's layout (rows, columns, value, type)
 * onto PivotSheet's PivotConfig and ChartType once the analytics dataset is parsed.
 */
export function buildPivotConfigFromDhis2Favorite(favorite, dataset, fallbackConfig) {
  if (!favorite || !dataset || !dataset.dhis2DimensionMap) {
    return { pivotConfig: fallbackConfig, chartType: 'bar', layoutMode: 'table' };
  }

  const dimMap = dataset.dhis2DimensionMap;
  const fieldNames = new Set(dataset.fields.map((f) => f.name));

  const mapDimToField = (dimObj) => {
    if (!dimObj || !dimObj.dimension) return null;
    const raw = dimObj.dimension;
    if (dimMap[raw] && fieldNames.has(dimMap[raw])) return dimMap[raw];
    if (dimObj.programStage?.id) {
      const qualified = `${dimObj.programStage.id}.${raw}`;
      if (dimMap[qualified] && fieldNames.has(dimMap[qualified])) return dimMap[qualified];
    }
    return null;
  };

  const rows = [];
  for (const r of favorite.rows || []) {
    const colName = mapDimToField(r);
    if (colName && !rows.includes(colName)) rows.push(colName);
  }

  const columns = [];
  for (const c of favorite.columns || []) {
    const colName = mapDimToField(c);
    if (colName && !rows.includes(colName) && !columns.includes(colName)) {
      columns.push(colName);
    }
  }

  // If favorite is LINE_LIST (all dimensions in columns, none in rows), pick smart row/col split
  if (rows.length === 0 && columns.length > 0) {
    const lowCardCols = columns
      .map((name) => dataset.fields.find((f) => f.name === name))
      .filter((f) => f && f.type !== 'number' && f.distinctCount >= 2 && f.distinctCount <= 40)
      .sort((a, b) => a.distinctCount - b.distinctCount);

    if (lowCardCols.length >= 1) {
      rows.push(lowCardCols[0].name);
      if (lowCardCols.length >= 2) rows.push(lowCardCols[1].name);
      const nextCol = lowCardCols.find((f) => !rows.includes(f.name) && f.distinctCount <= 8);
      columns.length = 0;
      if (nextCol) columns.push(nextCol.name);
    } else {
      return {
        pivotConfig: fallbackConfig,
        chartType: mapDhis2ChartType(favorite.type),
        layoutMode: 'table',
      };
    }
  }

  // Choose value field (prefer DHIS2 analytics "Value" column if present)
  const values = [];
  const valueCol =
    dimMap.value ||
    dataset.fields.find((f) => f.name.toLowerCase() === 'value' && f.type === 'number')?.name ||
    dataset.fields.find((f) => f.type === 'number' && !rows.includes(f.name) && !columns.includes(f.name))?.name;

  if (valueCol) {
    values.push({
      id: `val-dhis2-${valueCol}`,
      field: valueCol,
      aggregation: 'sum',
      displayAs: 'value',
      format: 'auto',
    });
  }

  // Auto-expand first row dimension level when nested
  const expandedRowKeys = [];
  if (rows.length > 1) {
    const firstSchema = dataset.fields.find((f) => f.name === rows[0]);
    if (firstSchema) {
      for (const v of firstSchema.distinctValues.slice(0, 3)) {
        expandedRowKeys.push(`${rows[0]}=${v}`);
      }
    }
  }

  return {
    pivotConfig: {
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
    },
    chartType: mapDhis2ChartType(favorite.type),
    layoutMode: 'table',
  };
}

function mapDhis2ChartType(dhis2Type) {
  const t = String(dhis2Type || '').toUpperCase();
  if (t.includes('STACKED')) return 'stackedBar';
  if (t.includes('LINE') || t.includes('AREA')) return 'line';
  return 'bar';
}

export function formatFavoriteTypeLabel(dhis2Type) {
  const map = {
    PIVOT_TABLE: 'Pivot Table',
    LINE_LIST: 'Line List',
    COLUMN: 'Column Chart',
    STACKED_COLUMN: 'Stacked Column',
    BAR: 'Bar Chart',
    STACKED_BAR: 'Stacked Bar',
    LINE: 'Line Chart',
    AREA: 'Area Chart',
    PIE: 'Pie Chart',
    SINGLE_VALUE: 'Single Value',
    YEAR_OVER_YEAR_LINE: 'YoY Line',
    YEAR_OVER_YEAR_COLUMN: 'YoY Column',
  };
  return map[String(dhis2Type || '').toUpperCase()] || String(dhis2Type || 'Event Viz');
}
