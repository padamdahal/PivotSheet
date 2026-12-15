import './index.css';
import { buildDatasetFromPayload } from './dataParser.js';
import {
  collectExpandableKeys,
  computePivotTable,
  exportPivotToCsv,
  formatPivotValue,
  getMetricHeaderTitle,
  GRAND_TOTAL_COL_KEY,
  suggestDefaultPivotConfig,
} from './pivotEngine.js';
import { renderPivotChart } from './chartRenderer.js';
import { generateStandalonePivotHtml } from './standaloneExporter.js';
import {
  buildEventAnalyticsEndpoint,
  buildPivotConfigFromDhis2Favorite,
  clearDhis2MetadataCache,
  connectDhis2Instance,
  detectNativeDhis2Host,
  dhis2Get,
  fetchEventVisualizationDetail,
  fetchEventVisualizationFavorites,
  fetchOptionSetsForAnalyticsPayload,
  fetchServerEnvConfig,
  normalizeBaseUrl,
} from './dhis2Client.js';

// ============================================================================
// Central Plain-JS DHIS2 App Shell & Pivot Workspace Store
// ============================================================================
const state = {
  shellPhase: 'boot', // 'boot' | 'gate' | 'app'

  // DHIS2 App Shell connection (credentials kept strictly in active memory)
  dhis2: {
    connected: false,
    transport: 'proxy', // 'native' | 'proxy'
    baseUrl: '',
    authType: 'basic', // 'basic' | 'pat' | 'env' | 'none'
    username: '',
    password: '',
    apiToken: '',
    me: null,
    systemInfo: null,
    apps: [],
    appsSearch: '',
    envConfig: { configured: false, baseUrl: '', authMode: 'none' },
    favorites: [],
    favoritesApiUrl: '',
    favoritesLoading: false,
    activeFavorite: null,
    analyticsMode: 'auto', // 'auto' | 'aggregate' | 'query'
    favoriteOutputType: 'EVENT',
  },

  // Dataset & Pivot state (Table by default; Split view removed)
  dataset: null,
  pivotConfig: null,
  lastPivotResult: null,
  activeTab: 'pivot',
  layoutMode: 'table', // 'table' | 'chart'
  chartType: 'bar',
  chartMetricId: '',
  globalSearch: '',
  fieldSearch: '',
  rawPage: 1,
  isLoading: false,
  errorMsg: '',
  dragPayload: null,
  connectAuthTab: 'basic',
  filterModal: {
    field: null,
    excludedDraft: new Set(),
    search: '',
  },
  drillDown: {
    title: '',
    rows: [],
  },
};

// ============================================================================
// DOM References
// ============================================================================
const dom = {
  // Shell Phase Containers
  dhis2BootScreen: document.getElementById('dhis2BootScreen'),
  dhis2BootStatusText: document.getElementById('dhis2BootStatusText'),
  dhis2ConnectionGate: document.getElementById('dhis2ConnectionGate'),
  gateBackToAppBtn: document.getElementById('gateBackToAppBtn'),
  dhis2AppShell: document.getElementById('dhis2AppShell'),

  // Connection Gate Form
  dhis2ConnectForm: document.getElementById('dhis2ConnectForm'),
  connectGateError: document.getElementById('connectGateError'),
  dhis2BaseUrlInput: document.getElementById('dhis2BaseUrlInput'),
  authModeBtns: document.querySelectorAll('.auth-mode-btn'),
  authModeEnvBtn: document.getElementById('authModeEnvBtn'),
  authBasicFields: document.getElementById('authBasicFields'),
  authPatFields: document.getElementById('authPatFields'),
  authEnvNotice: document.getElementById('authEnvNotice'),
  dhis2UsernameInput: document.getElementById('dhis2UsernameInput'),
  dhis2PasswordInput: document.getElementById('dhis2PasswordInput'),
  dhis2TokenInput: document.getElementById('dhis2TokenInput'),
  submitConnectDhis2Btn: document.getElementById('submitConnectDhis2Btn'),

  // Native-style DHIS2 Header Bar
  dhis2HomeLink: document.getElementById('dhis2HomeLink'),
  shellSystemName: document.getElementById('shellSystemName'),
  shellAppTitle: document.getElementById('shellAppTitle'),
  navTabBtns: document.querySelectorAll('.nav-tab-btn'),
  openManifestNavBtn: document.getElementById('openManifestNavBtn'),
  exportHtmlBtn: document.getElementById('exportHtmlBtn'),

  // Native DHIS2 Apps Menu
  dhis2AppsBtn: document.getElementById('dhis2AppsBtn'),
  dhis2AppsPopover: document.getElementById('dhis2AppsPopover'),
  dhis2AppsSearchInput: document.getElementById('dhis2AppsSearchInput'),
  dhis2ManageAppsLink: document.getElementById('dhis2ManageAppsLink'),
  dhis2AppsGrid: document.getElementById('dhis2AppsGrid'),

  // Native DHIS2 Profile Menu
  dhis2ProfileBtn: document.getElementById('dhis2ProfileBtn'),
  dhis2ProfileInitials: document.getElementById('dhis2ProfileInitials'),
  dhis2ProfilePopover: document.getElementById('dhis2ProfilePopover'),
  dhis2ProfileHeader: document.getElementById('dhis2ProfileHeader'),
  dhis2ProfileLinks: document.getElementById('dhis2ProfileLinks'),
  profileSwitchInstanceBtn: document.getElementById('profileSwitchInstanceBtn'),
  profileDisconnectBtn: document.getElementById('profileDisconnectBtn'),

  // Favorites Dropdown Bar
  eventFavoriteSelect: document.getElementById('eventFavoriteSelect'),
  refreshFavoritesBtn: document.getElementById('refreshFavoritesBtn'),
  dhis2ModeWrap: document.getElementById('dhis2ModeWrap'),
  dhis2ModeBtns: document.querySelectorAll('.dhis2-mode-btn'),

  // Secondary Toolbar
  datasetSummaryMeta: document.getElementById('datasetSummaryMeta'),
  globalSearchInput: document.getElementById('globalSearchInput'),
  layoutModeBtns: document.querySelectorAll('.layout-mode-btn'),
  totalsMenuBtn: document.getElementById('totalsMenuBtn'),
  totalsMenuPopover: document.getElementById('totalsMenuPopover'),
  optRowSubtotals: document.getElementById('optRowSubtotals'),
  optColSubtotals: document.getElementById('optColSubtotals'),
  optColGrandTotal: document.getElementById('optColGrandTotal'),
  optRowGrandTotal: document.getElementById('optRowGrandTotal'),
  expandAllBtn: document.getElementById('expandAllBtn'),
  collapseAllBtn: document.getElementById('collapseAllBtn'),
  exportCsvBtn: document.getElementById('exportCsvBtn'),

  // Error Banner
  errorBanner: document.getElementById('errorBanner'),
  errorBannerText: document.getElementById('errorBannerText'),
  dismissErrorBtn: document.getElementById('dismissErrorBtn'),

  // Main Workspace
  pivotTabPanel: document.getElementById('pivotTabPanel'),
  rawTabPanel: document.getElementById('rawTabPanel'),
  loadingSkeleton: document.getElementById('loadingSkeleton'),
  emptyDatasetState: document.getElementById('emptyDatasetState'),
  emptyStateHintText: document.getElementById('emptyStateHintText'),

  pivotChartCard: document.getElementById('pivotChartCard'),
  chartSubtitle: document.getElementById('chartSubtitle'),
  chartMetricSelect: document.getElementById('chartMetricSelect'),
  chartTypeBtns: document.querySelectorAll('.chart-type-btn'),
  chartLegend: document.getElementById('chartLegend'),
  chartStage: document.getElementById('chartStage'),

  pivotTableCard: document.getElementById('pivotTableCard'),
  pivotSummaryLine: document.getElementById('pivotSummaryLine'),
  pivotTableEl: document.getElementById('pivotTableEl'),

  schemaCountMeta: document.getElementById('schemaCountMeta'),
  schemaTableEl: document.getElementById('schemaTableEl'),
  rawPageMeta: document.getElementById('rawPageMeta'),
  rawPrevPageBtn: document.getElementById('rawPrevPageBtn'),
  rawNextPageBtn: document.getElementById('rawNextPageBtn'),
  rawDataTableEl: document.getElementById('rawDataTableEl'),

  // Right-Hand Pivot Field Builder
  fieldSearchInput: document.getElementById('fieldSearchInput'),
  fieldsPool: document.getElementById('fieldsPool'),
  dropZones: document.querySelectorAll('.drop-zone'),
  zoneFiltersList: document.getElementById('zoneFiltersList'),
  zoneColumnsList: document.getElementById('zoneColumnsList'),
  zoneRowsList: document.getElementById('zoneRowsList'),
  zoneValuesList: document.getElementById('zoneValuesList'),
  countFilters: document.getElementById('countFilters'),
  countColumns: document.getElementById('countColumns'),
  countRows: document.getElementById('countRows'),
  countValues: document.getElementById('countValues'),

  // App Shell Manifest Modal
  manifestModalBackdrop: document.getElementById('manifestModalBackdrop'),
  closeManifestModalBtn: document.getElementById('closeManifestModalBtn'),
  shellRuntimeModeValue: document.getElementById('shellRuntimeModeValue'),
  shellConnectedHostValue: document.getElementById('shellConnectedHostValue'),
  downloadDhis2ZipModalWrap: document.getElementById('downloadDhis2ZipModalWrap'),

  // Filter Modal
  filterModalBackdrop: document.getElementById('filterModalBackdrop'),
  filterModalTitle: document.getElementById('filterModalTitle'),
  closeFilterModalBtn: document.getElementById('closeFilterModalBtn'),
  filterValueSearch: document.getElementById('filterValueSearch'),
  filterSelectAllBtn: document.getElementById('filterSelectAllBtn'),
  filterClearAllBtn: document.getElementById('filterClearAllBtn'),
  filterSelectedCount: document.getElementById('filterSelectedCount'),
  filterChecklistBody: document.getElementById('filterChecklistBody'),
  cancelFilterBtn: document.getElementById('cancelFilterBtn'),
  applyFilterBtn: document.getElementById('applyFilterBtn'),

  // Drill-down Drawer
  drillDownBackdrop: document.getElementById('drillDownBackdrop'),
  drillDownSubtitle: document.getElementById('drillDownSubtitle'),
  exportDrillDownCsvBtn: document.getElementById('exportDrillDownCsvBtn'),
  closeDrillDownBtn: document.getElementById('closeDrillDownBtn'),
  drillDownTableEl: document.getElementById('drillDownTableEl'),
};

// ============================================================================
// Utilities & Shell Phase Control
// ============================================================================
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function safeExternalHref(rawHref, baseUrl) {
  if (!rawHref) return null;
  try {
    const resolved =
      rawHref.startsWith('/') && baseUrl ? `${normalizeBaseUrl(baseUrl)}${rawHref}` : rawHref;
    const u = new URL(resolved);
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.toString();
  } catch {
    return null;
  }
  return null;
}

function getInitials(name) {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'ME';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function downloadBlob(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function setShellPhase(phase) {
  state.shellPhase = phase;
  dom.dhis2BootScreen.classList.toggle('hidden', phase !== 'boot');
  dom.dhis2ConnectionGate.classList.toggle('hidden', phase !== 'gate');
  dom.dhis2AppShell.classList.toggle('hidden', phase !== 'app');

  if (phase === 'gate') {
    dom.gateBackToAppBtn.classList.toggle('hidden', !state.dhis2.connected);
    const hasEnv = Boolean(state.dhis2.envConfig?.configured);
    dom.authModeEnvBtn.classList.toggle('hidden', !hasEnv);
    if (!dom.dhis2BaseUrlInput.value) {
      dom.dhis2BaseUrlInput.value = state.dhis2.baseUrl || state.dhis2.envConfig?.baseUrl || '';
    }
    updateConnectAuthTab(
      hasEnv && !state.dhis2.connected ? 'env' : state.connectAuthTab || 'basic'
    );
    setTimeout(() => dom.dhis2BaseUrlInput.focus(), 40);
  }
}

function updateConnectAuthTab(mode) {
  state.connectAuthTab = mode;
  dom.authModeBtns.forEach((btn) => {
    const active = btn.getAttribute('data-auth-mode') === mode;
    btn.classList.toggle('bg-white', active);
    btn.classList.toggle('text-[#0F172A]', active);
    btn.classList.toggle('shadow-xs', active);
    btn.classList.toggle('text-[#475569]', !active);
  });
  dom.authBasicFields.classList.toggle('hidden', mode !== 'basic');
  dom.authPatFields.classList.toggle('hidden', mode !== 'pat');
  dom.authEnvNotice.classList.toggle('hidden', mode !== 'env');
}

function syncBrowserUrlParams() {
  try {
    const params = new URLSearchParams(window.location.search);
    if (state.dhis2.connected && state.dhis2.baseUrl) {
      params.set('dhis2Url', state.dhis2.baseUrl);
    } else {
      params.delete('dhis2Url');
    }
    if (state.dhis2.activeFavorite?.id) {
      params.set('favorite', state.dhis2.activeFavorite.id);
    } else {
      params.delete('favorite');
    }
    const qs = params.toString();
    const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}`;
    window.history.replaceState(null, '', nextUrl);
  } catch {
    // ignore history restrictions in sandboxed iframes
  }
}

function showError(msg) {
  state.errorMsg = msg;
  renderStatusChrome();
}

function clearError() {
  state.errorMsg = '';
  renderStatusChrome();
}

// ============================================================================
// Live DHIS2 Connection & Event Favorites Workflows
// ============================================================================
function getActiveDhis2Connection() {
  return {
    transport: state.dhis2.transport,
    baseUrl: state.dhis2.baseUrl,
    authType: state.dhis2.authType,
    username: state.dhis2.username,
    password: state.dhis2.password,
    apiToken: state.dhis2.apiToken,
  };
}

async function performDhis2Connect(connParams, autoLoadFavoriteId = '') {
  const conn = {
    transport: connParams.transport || 'proxy',
    baseUrl: normalizeBaseUrl(connParams.baseUrl),
    authType: connParams.authType || 'none',
    username: connParams.username || '',
    password: connParams.password || '',
    apiToken: connParams.apiToken || '',
  };

  const { me, systemInfo, apps } = await connectDhis2Instance(conn);

  state.dhis2.connected = true;
  state.dhis2.transport = conn.transport;
  state.dhis2.baseUrl = conn.baseUrl;
  state.dhis2.authType = conn.authType;
  state.dhis2.username = conn.username;
  state.dhis2.password = conn.password;
  state.dhis2.apiToken = conn.apiToken;
  state.dhis2.me = me;
  state.dhis2.systemInfo = systemInfo;
  state.dhis2.apps = apps;
  state.dhis2.appsSearch = '';
  dom.dhis2AppsSearchInput.value = '';

  // Reset previous server's dataset when switching DHIS2 instances
  state.dataset = null;
  state.pivotConfig = null;
  state.lastPivotResult = null;
  state.dhis2.activeFavorite = null;
  state.dhis2.favorites = [];
  state.layoutMode = 'table';
  clearError();

  syncBrowserUrlParams();
  setShellPhase('app');
  renderAll();

  // Immediately list ALL Event-type Visualizations from DHIS2 favorites into the dropdown
  await loadEventFavoritesList(autoLoadFavoriteId);
}

async function loadEventFavoritesList(autoSelectFavoriteId = '') {
  if (!state.dhis2.connected) return;
  state.dhis2.favoritesLoading = true;
  renderFavoritesDropdown();

  try {
    const res = await fetchEventVisualizationFavorites(getActiveDhis2Connection(), {
      outputTypeOnly: state.dhis2.favoriteOutputType,
    });
    state.dhis2.favorites = res.favorites;
    state.dhis2.favoritesApiUrl = res.resolvedUrl;

    renderFavoritesDropdown();
    renderWorkspaceView();

    if (autoSelectFavoriteId) {
      const target = res.favorites.find((f) => f.id === autoSelectFavoriteId);
      if (target) {
        await loadDhis2EventFavorite(target.id, target._resource);
      }
    }
  } catch (err) {
    showError(err instanceof Error ? err.message : 'Unable to list DHIS2 Event Visualizations.');
  } finally {
    state.dhis2.favoritesLoading = false;
    renderFavoritesDropdown();
    renderWorkspaceView();
  }
}

async function loadDhis2EventFavorite(
  favoriteId,
  resourceHint = 'eventVisualizations',
  forcedMode = ''
) {
  if (!state.dhis2.connected || !favoriteId) return;

  clearError();
  state.isLoading = true;
  renderAll();

  try {
    const conn = getActiveDhis2Connection();
    const existing = state.dhis2.favorites.find((f) => f.id === favoriteId);
    const resource = existing?._resource || resourceHint || 'eventVisualizations';

    const detailRes = await fetchEventVisualizationDetail(conn, favoriteId, resource);
    const favorite = detailRes.favorite;
    state.dhis2.activeFavorite = favorite;

    const requestedMode = forcedMode || (favorite.type === 'LINE_LIST' ? 'query' : 'aggregate');
    const querySpec = buildEventAnalyticsEndpoint(favorite, requestedMode);
    state.dhis2.analyticsMode = querySpec.mode;

    let analyticsRes;
    try {
      analyticsRes = await dhis2Get(conn, querySpec.endpoint);
    } catch (primaryErr) {
      // Automatic fallback between aggregate and query if a favorite's dimensions only work in the other mode
      if (!forcedMode) {
        const altMode = querySpec.mode === 'aggregate' ? 'query' : 'aggregate';
        const altSpec = buildEventAnalyticsEndpoint(favorite, altMode);
        analyticsRes = await dhis2Get(conn, altSpec.endpoint);
        state.dhis2.analyticsMode = altSpec.mode;
      } else {
        throw primaryErr;
      }
    }

    // Resolve OptionSet labels + codes for all Tracked Entity Attributes and Data Elements
    const optionSetLookup = await fetchOptionSetsForAnalyticsPayload(
      conn,
      analyticsRes.data,
      favorite
    );

    const dataset = buildDatasetFromPayload({
      sourceUrl: analyticsRes.resolvedUrl,
      sourceName: favorite.displayName || favorite.name || favorite.id,
      format: 'json',
      isBinary: false,
      jsonObject: analyticsRes.data,
      optionSetLookup,
    });
    dataset.dhis2Favorite = {
      id: favorite.id,
      name: favorite.displayName || favorite.name,
      type: favorite.type,
      outputType: favorite.outputType || 'EVENT',
      programName: favorite.program?.displayName || '',
      stageName: favorite.programStage?.displayName || '',
      analyticsMode: state.dhis2.analyticsMode,
    };

    const fallbackCfg = suggestDefaultPivotConfig(dataset);
    const mapped = buildPivotConfigFromDhis2Favorite(favorite, dataset, fallbackCfg);

    state.dataset = dataset;
    state.pivotConfig = mapped.pivotConfig;
    state.layoutMode = 'table';
    state.chartType = mapped.chartType;
    state.chartMetricId = state.pivotConfig.values[0]?.id || '';
    state.globalSearch = '';
    dom.globalSearchInput.value = '';
    state.rawPage = 1;

    syncTotalsCheckboxes();
    syncBrowserUrlParams();

    if (dataset.rows.length === 0) {
      showError(
        `DHIS2 favorite "${dataset.sourceName}" returned 0 event records for its configured period/org unit filters. Try switching between Aggregate and Raw Events mode.`
      );
    }
  } catch (err) {
    showError(
      err instanceof Error ? err.message : 'Unable to execute DHIS2 Event Analytics for this favorite.'
    );
  } finally {
    state.isLoading = false;
    renderAll();
  }
}

function disconnectDhis2() {
  clearDhis2MetadataCache(state.dhis2.baseUrl);
  state.dhis2.connected = false;
  state.dhis2.baseUrl = '';
  state.dhis2.username = '';
  state.dhis2.password = '';
  state.dhis2.apiToken = '';
  state.dhis2.me = null;
  state.dhis2.systemInfo = null;
  state.dhis2.apps = [];
  state.dhis2.favorites = [];
  state.dhis2.favoritesApiUrl = '';
  state.dhis2.activeFavorite = null;
  state.dataset = null;
  state.pivotConfig = null;
  state.lastPivotResult = null;
  dom.dhis2ProfilePopover.classList.add('hidden');
  dom.dhis2AppsPopover.classList.add('hidden');
  dom.connectGateError.classList.add('hidden');
  syncBrowserUrlParams();
  setShellPhase('gate');
}

// ============================================================================
// Pivot Configuration Mutations
// ============================================================================
function ensureConfig() {
  return state.pivotConfig || null;
}

function addFieldToZone(field, zone, insertIndex = -1) {
  const cfg = ensureConfig();
  if (!cfg) return;

  if (zone === 'rows') {
    if (!cfg.rows.includes(field)) {
      if (insertIndex >= 0 && insertIndex <= cfg.rows.length) cfg.rows.splice(insertIndex, 0, field);
      else cfg.rows.push(field);
    }
  } else if (zone === 'columns') {
    if (!cfg.columns.includes(field)) {
      if (insertIndex >= 0 && insertIndex <= cfg.columns.length) cfg.columns.splice(insertIndex, 0, field);
      else cfg.columns.push(field);
    }
  } else if (zone === 'filters') {
    if (!cfg.filters.some((f) => f.field === field)) {
      cfg.filters.push({ field, excludedValues: [] });
    }
  } else if (zone === 'values') {
    const schema = state.dataset?.fields.find((f) => f.name === field);
    const defaultAgg = schema?.type === 'number' ? 'sum' : 'count';
    const metric = {
      id: `val-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      field,
      aggregation: defaultAgg,
      displayAs: 'value',
      format: 'auto',
    };
    if (insertIndex >= 0 && insertIndex <= cfg.values.length) cfg.values.splice(insertIndex, 0, metric);
    else cfg.values.push(metric);
    if (!state.chartMetricId) state.chartMetricId = metric.id;
  }

  renderAll();
}

function removeFromZone(zone, index) {
  const cfg = ensureConfig();
  if (!cfg) return;
  if (zone === 'rows') cfg.rows.splice(index, 1);
  if (zone === 'columns') cfg.columns.splice(index, 1);
  if (zone === 'filters') cfg.filters.splice(index, 1);
  if (zone === 'values') {
    const removed = cfg.values.splice(index, 1)[0];
    if (removed && state.chartMetricId === removed.id) {
      state.chartMetricId = cfg.values[0]?.id || '';
    }
  }
  renderAll();
}

function moveWithinZone(zone, fromIdx, toIdx) {
  const cfg = ensureConfig();
  if (!cfg) return;
  const arr = cfg[zone];
  if (!Array.isArray(arr) || fromIdx < 0 || fromIdx >= arr.length || toIdx < 0 || toIdx >= arr.length) return;
  const [item] = arr.splice(fromIdx, 1);
  arr.splice(toIdx, 0, item);
  renderAll();
}

function transferZoneItem(fromZone, fromIndex, toZone, insertIndex = -1) {
  const cfg = ensureConfig();
  if (!cfg) return;

  if (fromZone === toZone) {
    if (insertIndex >= 0 && insertIndex !== fromIndex) {
      const adjusted = insertIndex > fromIndex ? insertIndex - 1 : insertIndex;
      moveWithinZone(fromZone, fromIndex, adjusted);
    }
    return;
  }

  const sourceArr = cfg[fromZone];
  if (!sourceArr || fromIndex < 0 || fromIndex >= sourceArr.length) return;
  const item = sourceArr[fromIndex];
  const fieldName = typeof item === 'string' ? item : item.field;

  sourceArr.splice(fromIndex, 1);
  addFieldToZone(fieldName, toZone, insertIndex);
}

function toggleRowNode(nodeKey) {
  const cfg = ensureConfig();
  if (!cfg) return;
  const idx = cfg.expandedRowKeys.indexOf(nodeKey);
  if (idx >= 0) cfg.expandedRowKeys.splice(idx, 1);
  else cfg.expandedRowKeys.push(nodeKey);
  renderWorkspaceView();
}

function toggleColNode(nodeKey) {
  const cfg = ensureConfig();
  if (!cfg) return;
  const idx = cfg.expandedColKeys.indexOf(nodeKey);
  if (idx >= 0) cfg.expandedColKeys.splice(idx, 1);
  else cfg.expandedColKeys.push(nodeKey);
  renderWorkspaceView();
}

function cycleSort(target, colKey = '', valueId = '') {
  const cfg = ensureConfig();
  if (!cfg) return;
  const cur = cfg.sortBy;
  const same =
    cur &&
    cur.target === target &&
    (cur.colKey || '') === (colKey || '') &&
    (cur.valueId || '') === (valueId || '');

  if (!same) {
    cfg.sortBy = {
      target,
      colKey,
      valueId,
      direction: target === 'rowLabel' ? 'asc' : 'desc',
    };
  } else if (
    (target === 'rowLabel' && cur.direction === 'asc') ||
    (target !== 'rowLabel' && cur.direction === 'desc')
  ) {
    cfg.sortBy = {
      ...cur,
      direction: cur.direction === 'asc' ? 'desc' : 'asc',
    };
  } else {
    cfg.sortBy = null;
  }
  renderWorkspaceView();
}

// ============================================================================
// Rendering: Native-style DHIS2 HeaderBar, Apps Menu Grid & Profile Menu
// ============================================================================
function renderDhis2ShellChrome() {
  const { connected, transport, baseUrl, me, systemInfo } = state.dhis2;
  if (!connected) return;

  const sysName = systemInfo?.systemName || 'DHIS2';
  dom.shellSystemName.textContent = sysName;
  dom.shellAppTitle.textContent = 'PivotSheet';

  const homeHref = safeExternalHref('/dhis-web-dashboard/', baseUrl) || safeExternalHref(baseUrl, '');
  if (homeHref) {
    dom.dhis2HomeLink.setAttribute('href', homeHref);
    if (transport === 'native') {
      dom.dhis2HomeLink.removeAttribute('target');
    } else {
      dom.dhis2HomeLink.setAttribute('target', '_blank');
    }
  }

  const manageHref = safeExternalHref('/dhis-web-app-management/', baseUrl);
  if (manageHref) {
    dom.dhis2ManageAppsLink.setAttribute('href', manageHref);
    dom.dhis2ManageAppsLink.classList.remove('hidden');
  } else {
    dom.dhis2ManageAppsLink.classList.add('hidden');
  }

  let hostShort = baseUrl;
  try {
    const u = new URL(baseUrl);
    hostShort = `${u.host}${u.pathname === '/' ? '' : u.pathname}`;
  } catch {
    // keep raw
  }

  const displayName = me?.displayName || me?.name || me?.username || 'User';
  const initials = getInitials(displayName);
  dom.dhis2ProfileInitials.textContent = initials;

  dom.dhis2ProfileHeader.innerHTML = `
    <div class="w-10 h-10 rounded-full bg-[#2C6693] text-white font-display font-bold text-sm flex items-center justify-center shrink-0">
      ${escapeHtml(initials)}
    </div>
    <div class="min-w-0">
      <div class="font-semibold text-[#0F172A] truncate">${escapeHtml(displayName)}</div>
      <div class="text-[#475569] truncate">${escapeHtml(me?.email || me?.username || '')}</div>
      <div class="text-[11px] text-[#64748B] font-mono truncate mt-0.5" title="${escapeHtml(baseUrl)}">
        ${escapeHtml(hostShort)}${systemInfo?.version ? ` · v${escapeHtml(systemInfo.version)}` : ''}
      </div>
    </div>
  `;

  const nativeProfileLinks = [
    { label: 'Settings', path: '/dhis-web-user-profile/#/settings' },
    { label: 'Account', path: '/dhis-web-user-profile/#/account' },
    { label: 'Profile', path: '/dhis-web-user-profile/#/profile' },
    { label: 'About DHIS2', path: '/dhis-web-user-profile/#/aboutPage' },
  ];

  dom.dhis2ProfileLinks.innerHTML = nativeProfileLinks
    .map((item) => {
      const href = safeExternalHref(item.path, baseUrl);
      if (!href) return '';
      const targetAttr = transport === 'native' ? '' : 'target="_blank" rel="noopener noreferrer"';
      return `
        <a
          href="${escapeHtml(href)}"
          ${targetAttr}
          class="flex items-center justify-between px-4 py-2 text-[#1E293B] hover:bg-[#F1F5F9] transition-colors"
        >
          <span>${escapeHtml(item.label)}</span>
          <span class="text-[10px] text-[#94A3B8]">↗</span>
        </a>
      `;
    })
    .join('');

  dom.profileSwitchInstanceBtn.classList.toggle('hidden', transport === 'native');
  dom.profileDisconnectBtn.classList.toggle('hidden', transport === 'native');

  dom.shellRuntimeModeValue.textContent =
    transport === 'native' ? 'Native DHIS2 App Host' : 'External DHIS2 App Shell Proxy';
  dom.shellConnectedHostValue.textContent = hostShort;
  if (dom.downloadDhis2ZipModalWrap) {
    dom.downloadDhis2ZipModalWrap.classList.toggle('hidden', transport === 'native');
  }

  renderNativeAppsMenuGrid();
}

function getAppMonogramColor(name) {
  const palette = ['#2C6693', '#15803D', '#0369A1', '#475569', '#0F766E', '#B45309'];
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return palette[hash % palette.length];
}

function renderNativeAppsMenuGrid() {
  const { apps, appsSearch, baseUrl, transport } = state.dhis2;
  const q = (appsSearch || '').trim().toLowerCase();

  // Fallback core DHIS2 apps if the server didn't return modules
  const fallbackCoreApps =
    apps.length > 0
      ? apps
      : [
          { name: 'Dashboard', launchUrl: safeExternalHref('/dhis-web-dashboard/', baseUrl), iconUrl: '' },
          { name: 'Data Visualizer', launchUrl: safeExternalHref('/dhis-web-data-visualizer/', baseUrl), iconUrl: '' },
          { name: 'Line Listing', launchUrl: safeExternalHref('/api/apps/line-listing/index.html', baseUrl), iconUrl: '' },
          { name: 'Event Reports', launchUrl: safeExternalHref('/dhis-web-event-reports/', baseUrl), iconUrl: '' },
          { name: 'Capture', launchUrl: safeExternalHref('/dhis-web-capture/', baseUrl), iconUrl: '' },
          { name: 'Maps', launchUrl: safeExternalHref('/dhis-web-maps/', baseUrl), iconUrl: '' },
          { name: 'Maintenance', launchUrl: safeExternalHref('/dhis-web-maintenance/', baseUrl), iconUrl: '' },
          { name: 'App Management', launchUrl: safeExternalHref('/dhis-web-app-management/', baseUrl), iconUrl: '' },
        ].filter((a) => Boolean(a.launchUrl));

  const visibleApps = q
    ? fallbackCoreApps.filter((a) => a.name.toLowerCase().includes(q))
    : fallbackCoreApps;

  if (visibleApps.length === 0) {
    dom.dhis2AppsGrid.innerHTML = `
      <div class="col-span-3 py-8 text-center text-xs text-[#64748B]">
        No matching DHIS2 apps found.
      </div>
    `;
    return;
  }

  dom.dhis2AppsGrid.innerHTML = visibleApps
    .map((appItem) => {
      const safeHref = safeExternalHref(appItem.launchUrl, baseUrl);
      if (!safeHref) return '';
      const safeIcon = safeExternalHref(appItem.iconUrl, baseUrl);
      const initials = getInitials(appItem.name);
      const tileColor = getAppMonogramColor(appItem.name);
      const targetAttr = transport === 'native' ? '' : 'target="_blank" rel="noopener noreferrer"';

      return `
        <a
          href="${escapeHtml(safeHref)}"
          ${targetAttr}
          title="${escapeHtml(appItem.name)}"
          class="group flex flex-col items-center justify-start gap-2 p-2.5 rounded-md hover:bg-[#F1F5F9] transition-colors text-center"
        >
          <div class="w-11 h-11 rounded-md bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-center overflow-hidden shrink-0">
            ${
              safeIcon
                ? `<img
                    src="${escapeHtml(safeIcon)}"
                    alt="${escapeHtml(appItem.name)}"
                    referrerpolicy="no-referrer"
                    class="dhis2-app-icon-img w-8 h-8 object-contain"
                  />`
                : ''
            }
            <span
              class="dhis2-app-icon-fallback ${safeIcon ? 'hidden' : 'flex'} w-full h-full items-center justify-center text-xs font-display font-bold text-white"
              style="background-color: ${tileColor}"
            >
              ${escapeHtml(initials)}
            </span>
          </div>
          <span class="text-[11px] font-medium text-[#1E293B] leading-tight line-clamp-2 w-full">
            ${escapeHtml(appItem.name)}
          </span>
        </a>
      `;
    })
    .join('');

  // Zero-broken-image fallback: if an external DHIS2 server blocks unauthenticated icon fetches, reveal clean monogram tile
  dom.dhis2AppsGrid.querySelectorAll('.dhis2-app-icon-img').forEach((img) => {
    img.addEventListener('error', () => {
      img.classList.add('hidden');
      const fallback = img.nextElementSibling;
      if (fallback) {
        fallback.classList.remove('hidden');
        fallback.classList.add('flex');
      }
    });
  });
}

// ============================================================================
// Rendering: Event Favorites URL Dropdown (No [Line List] or Type Prefixes)
// ============================================================================
function renderFavoritesDropdown() {
  const { favorites, favoritesLoading, activeFavorite } = state.dhis2;

  if (favoritesLoading) {
    dom.eventFavoriteSelect.innerHTML =
      '<option value="">Loading DHIS2 Event Visualizations...</option>';
    return;
  }

  if (favorites.length === 0) {
    dom.eventFavoriteSelect.innerHTML =
      '<option value="">No Event Visualizations found</option>';
    return;
  }

  const activeId = activeFavorite?.id || '';
  dom.eventFavoriteSelect.innerHTML = [
    `<option value="">Select Event Visualization (${favorites.length})...</option>`,
    ...favorites.map(
      (fav) =>
        `<option value="${escapeHtml(fav.id)}" ${
          fav.id === activeId ? 'selected' : ''
        }>${escapeHtml(fav.displayName)}</option>`
    ),
  ].join('');
}

// ============================================================================
// Rendering: Status Chrome, Field Builder, Pivot Grid & Raw Data
// ============================================================================
function syncTotalsCheckboxes() {
  if (!state.pivotConfig) return;
  dom.optRowSubtotals.checked = state.pivotConfig.showRowSubtotals;
  dom.optColSubtotals.checked = state.pivotConfig.showColSubtotals;
  dom.optColGrandTotal.checked = state.pivotConfig.showColGrandTotal;
  dom.optRowGrandTotal.checked = state.pivotConfig.showRowGrandTotal;
}

function renderStatusChrome() {
  if (state.errorMsg) {
    dom.errorBannerText.textContent = state.errorMsg;
    dom.errorBanner.classList.remove('hidden');
  } else {
    dom.errorBanner.classList.add('hidden');
  }

  const hasData = Boolean(state.dataset && state.dataset.rows.length > 0);
  dom.exportHtmlBtn.disabled = !hasData;
  dom.exportCsvBtn.disabled = !hasData;

  // DHIS2 Aggregate / Raw Events mode toggle
  const hasFav = Boolean(state.dhis2.activeFavorite);
  dom.dhis2ModeWrap.classList.toggle('hidden', !hasFav);
  dom.dhis2ModeWrap.classList.toggle('flex', hasFav);
  dom.dhis2ModeBtns.forEach((btn) => {
    const m = btn.getAttribute('data-dhis2-mode');
    const active = m === state.dhis2.analyticsMode;
    btn.classList.toggle('bg-white', active);
    btn.classList.toggle('text-[#0F172A]', active);
    btn.classList.toggle('shadow-xs', active);
    btn.classList.toggle('text-[#475569]', !active);
  });

  // Nav tabs
  dom.navTabBtns.forEach((btn) => {
    const tab = btn.getAttribute('data-nav-tab');
    const active = tab === state.activeTab;
    btn.classList.toggle('text-white', active);
    btn.classList.toggle('border-white', active);
    btn.classList.toggle('border-transparent', !active);
  });

  // View mode segmented control (Table | Chart)
  dom.layoutModeBtns.forEach((btn) => {
    const mode = btn.getAttribute('data-layout-mode');
    const active = mode === state.layoutMode;
    btn.classList.toggle('bg-white', active);
    btn.classList.toggle('text-[#0F172A]', active);
    btn.classList.toggle('shadow-xs', active);
    btn.classList.toggle('text-[#475569]', !active);
  });

  // Chart type segmented control
  dom.chartTypeBtns.forEach((btn) => {
    const ct = btn.getAttribute('data-chart-type');
    const active = ct === state.chartType;
    btn.classList.toggle('bg-white', active);
    btn.classList.toggle('text-[#0F172A]', active);
    btn.classList.toggle('shadow-xs', active);
    btn.classList.toggle('text-[#475569]', !active);
  });

  // Dataset summary metadata (clean unboxed text with · separators)
  if (state.dataset) {
    const parts = [
      state.dataset.sourceName,
      `${state.dataset.rows.length.toLocaleString()} rows`,
      `${state.dataset.fields.length} columns`,
      state.dataset.format === 'dhis2' ? 'DHIS2 Analytics' : state.dataset.format.toUpperCase(),
    ];
    if (state.dataset.dhis2Favorite?.programName) {
      parts.push(`Program: ${state.dataset.dhis2Favorite.programName}`);
    }
    dom.datasetSummaryMeta.innerHTML = parts
      .map((p) => `<span class="truncate">${escapeHtml(p)}</span>`)
      .join('<span aria-hidden="true" class="text-[#CBD5E1]">·</span>');
  } else if (state.dhis2.connected) {
    const favCount = state.dhis2.favorites.length;
    const sysName = state.dhis2.systemInfo?.systemName || 'DHIS2';
    dom.datasetSummaryMeta.textContent = state.dhis2.favoritesLoading
      ? `Connected to ${sysName} · Loading Event Visualizations...`
      : `Connected to ${sysName} · ${favCount.toLocaleString()} Event Visualizations available`;
  } else {
    dom.datasetSummaryMeta.textContent = 'Select an Event Visualization from the dropdown above';
  }
}

function renderFieldBuilder() {
  if (!state.dataset || !state.pivotConfig) {
    dom.fieldsPool.innerHTML =
      '<div class="text-xs text-[#64748B] p-3 text-center">Select an Event Visualization to view fields.</div>';
    dom.zoneFiltersList.innerHTML = '';
    dom.zoneColumnsList.innerHTML = '';
    dom.zoneRowsList.innerHTML = '';
    dom.zoneValuesList.innerHTML = '';
    dom.countFilters.textContent = '0';
    dom.countColumns.textContent = '0';
    dom.countRows.textContent = '0';
    dom.countValues.textContent = '0';
    return;
  }

  const q = state.fieldSearch.trim().toLowerCase();
  const filteredFields = state.dataset.fields.filter((f) =>
    f.name.toLowerCase().includes(q)
  );

  const typeGlyph = {
    number: '#',
    date: 'D',
    boolean: '?',
    string: 'T',
  };

  if (filteredFields.length === 0) {
    dom.fieldsPool.innerHTML =
      '<div class="text-xs text-[#64748B] p-2 text-center">No matching fields.</div>';
  } else {
    dom.fieldsPool.innerHTML = filteredFields
      .map((f) => {
        const activeFilter = state.pivotConfig.filters.find((fl) => fl.field === f.name);
        const isFiltered = activeFilter && activeFilter.excludedValues.length > 0;
        return `
          <div
            class="field-pool-item group flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-sm bg-white border border-[#E2E8F0] mb-1 text-xs cursor-grab hover:border-[#94A3B8] transition-colors"
            draggable="true"
            data-field="${escapeHtml(f.name)}"
          >
            <div class="flex items-center gap-2 min-w-0">
              <span class="font-mono text-[11px] font-semibold text-[#64748B] w-3.5 text-center shrink-0">${typeGlyph[f.type] || 'T'}</span>
              <span class="truncate font-medium text-[#0F172A]" title="${escapeHtml(f.name)}">${escapeHtml(f.name)}</span>
            </div>
            <div class="flex items-center gap-0.5 shrink-0">
              <button type="button" data-quick-add="rows" data-field="${escapeHtml(f.name)}" title="Add to Rows" class="px-1.5 py-0.5 text-[10px] font-semibold text-[#475569] hover:text-[#15803D] hover:bg-[#DCFCE7] rounded-xs">+R</button>
              <button type="button" data-quick-add="columns" data-field="${escapeHtml(f.name)}" title="Add to Columns" class="px-1.5 py-0.5 text-[10px] font-semibold text-[#475569] hover:text-[#15803D] hover:bg-[#DCFCE7] rounded-xs">+C</button>
              <button type="button" data-quick-add="values" data-field="${escapeHtml(f.name)}" title="Add to Values" class="px-1.5 py-0.5 text-[10px] font-semibold text-[#475569] hover:text-[#15803D] hover:bg-[#DCFCE7] rounded-xs">+V</button>
              <button type="button" data-open-filter="${escapeHtml(f.name)}" title="Filter values" class="px-1.5 py-0.5 text-[10px] font-semibold rounded-xs ${
          isFiltered ? 'text-[#15803D] bg-[#DCFCE7]' : 'text-[#475569] hover:bg-[#F1F5F9]'
        }">F</button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  renderZoneChips('filters', dom.zoneFiltersList, dom.countFilters);
  renderZoneChips('columns', dom.zoneColumnsList, dom.countColumns);
  renderZoneChips('rows', dom.zoneRowsList, dom.countRows);
  renderZoneChips('values', dom.zoneValuesList, dom.countValues);
}

function renderZoneChips(zone, container, countEl) {
  const items = state.pivotConfig[zone] || [];
  countEl.textContent = String(items.length);

  if (items.length === 0) {
    container.innerHTML =
      '<div class="text-[11px] text-[#94A3B8] py-1.5 px-1">Drag fields here or click +R / +C / +V</div>';
    return;
  }

  container.innerHTML = items
    .map((item, idx) => {
      const fieldName = typeof item === 'string' ? item : item.field;
      const filterRule = state.pivotConfig.filters.find((f) => f.field === fieldName);
      const excludedCount = filterRule ? filterRule.excludedValues.length : 0;

      if (zone === 'values') {
        return `
          <div
            class="zone-chip bg-white border border-[#E2E8F0] rounded-sm p-2 text-xs cursor-grab space-y-1.5"
            draggable="true"
            data-zone="values"
            data-index="${idx}"
            data-field="${escapeHtml(fieldName)}"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="font-semibold text-[#0F172A] truncate" title="${escapeHtml(fieldName)}">${escapeHtml(fieldName)}</span>
              <div class="flex items-center gap-0.5 shrink-0">
                ${
                  idx > 0
                    ? `<button type="button" data-move-up="values" data-index="${idx}" class="px-1 text-[#64748B] hover:text-[#0F172A]" title="Move up">↑</button>`
                    : ''
                }
                ${
                  idx < items.length - 1
                    ? `<button type="button" data-move-down="values" data-index="${idx}" class="px-1 text-[#64748B] hover:text-[#0F172A]" title="Move down">↓</button>`
                    : ''
                }
                <button type="button" data-remove-zone="values" data-index="${idx}" class="px-1.5 text-[#64748B] hover:text-[#DC2626] font-bold" title="Remove">×</button>
              </div>
            </div>
            <div class="grid grid-cols-3 gap-1">
              <select data-val-prop="aggregation" data-index="${idx}" aria-label="Aggregation" class="h-7 px-1 text-[11px] bg-[#F8FAFC] border border-[#E2E8F0] rounded-xs text-[#0F172A]">
                <option value="sum" ${item.aggregation === 'sum' ? 'selected' : ''}>Sum</option>
                <option value="count" ${item.aggregation === 'count' ? 'selected' : ''}>Count</option>
                <option value="distinct" ${item.aggregation === 'distinct' ? 'selected' : ''}>Distinct</option>
                <option value="avg" ${item.aggregation === 'avg' ? 'selected' : ''}>Avg</option>
                <option value="min" ${item.aggregation === 'min' ? 'selected' : ''}>Min</option>
                <option value="max" ${item.aggregation === 'max' ? 'selected' : ''}>Max</option>
              </select>
              <select data-val-prop="displayAs" data-index="${idx}" aria-label="Show values as" class="h-7 px-1 text-[11px] bg-[#F8FAFC] border border-[#E2E8F0] rounded-xs text-[#0F172A]">
                <option value="value" ${item.displayAs === 'value' ? 'selected' : ''}>Value</option>
                <option value="pctGrand" ${item.displayAs === 'pctGrand' ? 'selected' : ''}>% Total</option>
                <option value="pctRow" ${item.displayAs === 'pctRow' ? 'selected' : ''}>% Row</option>
                <option value="pctCol" ${item.displayAs === 'pctCol' ? 'selected' : ''}>% Col</option>
              </select>
              <select data-val-prop="format" data-index="${idx}" aria-label="Number format" class="h-7 px-1 text-[11px] bg-[#F8FAFC] border border-[#E2E8F0] rounded-xs text-[#0F172A]">
                <option value="auto" ${item.format === 'auto' ? 'selected' : ''}>Auto</option>
                <option value="number" ${item.format === 'number' ? 'selected' : ''}>Number</option>
                <option value="currency" ${item.format === 'currency' ? 'selected' : ''}>USD ($)</option>
                <option value="percent" ${item.format === 'percent' ? 'selected' : ''}>Percent</option>
              </select>
            </div>
          </div>
        `;
      }

      return `
        <div
          class="zone-chip bg-white border border-[#E2E8F0] rounded-sm px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs cursor-grab hover:border-[#94A3B8]"
          draggable="true"
          data-zone="${zone}"
          data-index="${idx}"
          data-field="${escapeHtml(fieldName)}"
        >
          <div class="flex items-center gap-1.5 min-w-0">
            <span class="font-medium text-[#0F172A] truncate">${escapeHtml(fieldName)}</span>
            ${
              excludedCount > 0
                ? `<span class="font-mono text-[10px] text-[#15803D] font-semibold shrink-0">(-${excludedCount})</span>`
                : ''
            }
          </div>
          <div class="flex items-center gap-1 shrink-0">
            <button type="button" data-open-filter="${escapeHtml(fieldName)}" class="px-1.5 py-0.5 text-[10px] font-semibold rounded-xs ${
        excludedCount > 0
          ? 'text-[#15803D] bg-[#DCFCE7]'
          : 'text-[#475569] hover:bg-[#F1F5F9]'
      }" title="Filter values">Filter</button>
            ${
              idx > 0
                ? `<button type="button" data-move-up="${zone}" data-index="${idx}" class="px-1 text-[#64748B] hover:text-[#0F172A]" title="Move up">↑</button>`
                : ''
            }
            ${
              idx < items.length - 1
                ? `<button type="button" data-move-down="${zone}" data-index="${idx}" class="px-1 text-[#64748B] hover:text-[#0F172A]" title="Move down">↓</button>`
                : ''
            }
            <button type="button" data-remove-zone="${zone}" data-index="${idx}" class="px-1 text-[#64748B] hover:text-[#DC2626] font-bold" title="Remove">×</button>
          </div>
        </div>
      `;
    })
    .join('');
}

function renderWorkspaceView() {
  const isPivotTab = state.activeTab === 'pivot';
  dom.pivotTabPanel.classList.toggle('hidden', !isPivotTab);
  dom.pivotTabPanel.classList.toggle('flex', isPivotTab);
  dom.rawTabPanel.classList.toggle('hidden', isPivotTab);
  dom.rawTabPanel.classList.toggle('flex', !isPivotTab);

  dom.loadingSkeleton.classList.toggle('hidden', !state.isLoading);

  if (state.isLoading) {
    dom.emptyDatasetState.classList.add('hidden');
    dom.pivotChartCard.classList.add('hidden');
    dom.pivotTableCard.classList.add('hidden');
    return;
  }

  if (!state.dataset || !state.pivotConfig) {
    const count = state.dhis2.favorites.length;
    if (state.dhis2.favoritesLoading) {
      dom.emptyStateHintText.textContent =
        'Loading Event-type Visualizations from the connected DHIS2 server...';
    } else if (count > 0) {
      dom.emptyStateHintText.textContent = `${count.toLocaleString()} Event Visualization favorites loaded from ${
        state.dhis2.systemInfo?.systemName || 'DHIS2'
      }. Choose one from the dropdown above to open its pivot table.`;
    } else {
      dom.emptyStateHintText.textContent =
        'No Event-type Visualization favorites were returned by this server.';
    }
    dom.emptyDatasetState.classList.remove('hidden');
    dom.pivotChartCard.classList.add('hidden');
    dom.pivotTableCard.classList.add('hidden');
    return;
  }

  dom.emptyDatasetState.classList.add('hidden');

  if (isPivotTab) {
    const result = computePivotTable(
      state.dataset.rows,
      state.pivotConfig,
      state.globalSearch
    );
    state.lastPivotResult = result;

    // Table by default, or Chart (Split view removed)
    const showChart = state.layoutMode === 'chart';
    const showTable = !showChart;

    dom.pivotChartCard.classList.toggle('hidden', !showChart);
    dom.pivotTableCard.classList.toggle('hidden', !showTable);

    if (showChart) {
      if (result.effectiveValues.length > 1) {
        dom.chartMetricSelect.classList.remove('hidden');
        dom.chartMetricSelect.innerHTML = result.effectiveValues
          .map(
            (vf) =>
              `<option value="${escapeHtml(vf.id)}" ${
                vf.id === state.chartMetricId ? 'selected' : ''
              }>${escapeHtml(getMetricHeaderTitle(vf))}</option>`
          )
          .join('');
      } else {
        dom.chartMetricSelect.classList.add('hidden');
      }

      renderPivotChart({
        stageEl: dom.chartStage,
        legendEl: dom.chartLegend,
        subtitleEl: dom.chartSubtitle,
        result,
        chartType: state.chartType,
        metricId: state.chartMetricId || result.effectiveValues[0]?.id,
      });
    }

    if (showTable) {
      renderPivotTable(result);
    }
  } else {
    renderRawDataView();
  }
}

function renderPivotTable(result) {
  const {
    filteredRowIndices,
    flattenedRows,
    flattenedCols,
    colHeaderRows,
    effectiveValues,
    cells,
  } = result;

  const totalSource = state.dataset.rows.length;
  const activeFiltersCount = state.pivotConfig.filters.filter(
    (f) => f.excludedValues.length > 0
  ).length;
  const summaryParts = [
    `${filteredRowIndices.length.toLocaleString()} of ${totalSource.toLocaleString()} records`,
    `${flattenedRows.length} pivot rows`,
    `${flattenedCols.length} pivot columns`,
  ];
  if (activeFiltersCount > 0) summaryParts.push(`${activeFiltersCount} active filters`);
  dom.pivotSummaryLine.innerHTML = summaryParts
    .map((p) => `<span>${escapeHtml(p)}</span>`)
    .join('<span aria-hidden="true" class="mx-2 text-[#CBD5E1]">·</span>');

  if (filteredRowIndices.length === 0) {
    dom.pivotTableEl.innerHTML =
      '<tbody><tr><td class="p-8 text-center text-sm text-[#64748B]">No source records match the active filters or search query.</td></tr></tbody>';
    return;
  }

  const headerDepth = colHeaderRows.length;
  const rowDimTitle =
    state.pivotConfig.rows.length > 0 ? state.pivotConfig.rows.join(' / ') : 'Summary';
  const curSort = state.pivotConfig.sortBy;
  const rowSortArrow =
    curSort && curSort.target === 'rowLabel' ? (curSort.direction === 'asc' ? ' ↑' : ' ↓') : '';

  const theadRowsHtml = colHeaderRows
    .map((hdrCells, levelIdx) => {
      const cellsHtml = [];
      if (levelIdx === 0) {
        cellsHtml.push(`
          <th
            rowspan="${headerDepth}"
            data-sort-target="rowLabel"
            class="sticky left-0 top-0 z-30 bg-[#F1F5F9] border-b border-r border-[#CBD5E1] px-3 py-2 text-left font-semibold text-[#0F172A] min-w-[200px] cursor-pointer hover:bg-[#E2E8F0] whitespace-nowrap select-none"
          >
            ${escapeHtml(rowDimTitle)}${rowSortArrow}
          </th>
        `);
      }

      hdrCells.forEach((cell) => {
        const isSorted =
          curSort &&
          curSort.target !== 'rowLabel' &&
          (curSort.colKey || '') === (cell.colLeafKey || '') &&
          (curSort.valueId || '') === (cell.valueId || '');
        const arrow = isSorted ? (curSort.direction === 'asc' ? ' ↑' : ' ↓') : '';

        const bgClass =
          cell.kind === 'grandTotal'
            ? 'bg-[#E2E8F0] text-[#0F172A]'
            : 'bg-[#F1F5F9] text-[#0F172A]';

        const toggleBtn = cell.hasChildren
          ? `<button type="button" data-toggle-col="${escapeHtml(
              cell.nodeKey
            )}" class="inline-flex items-center justify-center w-4 h-4 mr-1.5 text-[10px] bg-white border border-[#CBD5E1] rounded-xs hover:border-[#15803D] text-[#0F172A]">${
              cell.isExpanded ? '▾' : '▸'
            }</button>`
          : '';

        const sortAttrs = cell.sortable
          ? `data-sort-target="${
              cell.colLeafKey === GRAND_TOTAL_COL_KEY ? 'grandTotal' : 'colKey'
            }" data-sort-col="${escapeHtml(cell.colLeafKey)}" data-sort-val="${escapeHtml(
              cell.valueId
            )}"`
          : '';

        cellsHtml.push(`
          <th
            colspan="${cell.colSpan}"
            rowspan="${cell.rowSpan}"
            ${sortAttrs}
            class="${bgClass} border-b border-r border-[#CBD5E1] px-3 py-2 ${
          cell.colSpan > 1 && cell.hasChildren ? 'text-center' : 'text-right'
        } font-semibold whitespace-nowrap select-none ${
          cell.sortable ? 'cursor-pointer hover:bg-[#E2E8F0]' : ''
        }"
          >
            ${toggleBtn}<span>${escapeHtml(cell.label)}${arrow}</span>
          </th>
        `);
      });

      return `<tr>${cellsHtml.join('')}</tr>`;
    })
    .join('');

  const tbodyRowsHtml = flattenedRows
    .map((row) => {
      const isSubtotal = row.kind === 'subtotal';
      const isGrandTotal = row.kind === 'grandTotal';
      const rowBg = isGrandTotal
        ? 'bg-[#F1F5F9] font-bold border-t-2 border-[#CBD5E1]'
        : isSubtotal
        ? 'bg-[#F8FAFC] font-semibold'
        : 'bg-white hover:bg-[#F8FAFC]';

      const stickyCellBg = isGrandTotal
        ? 'bg-[#F1F5F9]'
        : isSubtotal
        ? 'bg-[#F8FAFC]'
        : 'bg-white';

      const indentPx = 12 + row.level * 18;
      const toggleBtn = row.hasChildren
        ? `<button type="button" data-toggle-row="${escapeHtml(
            row.key
          )}" class="inline-flex items-center justify-center w-4 h-4 mr-1.5 text-[10px] bg-white border border-[#CBD5E1] rounded-xs hover:border-[#15803D] text-[#0F172A] shrink-0">${
            row.isExpanded ? '▾' : '▸'
          }</button>`
        : row.level > 0 && !isSubtotal
        ? '<span class="inline-block w-4 mr-1.5"></span>'
        : '';

      const rowLabelFont =
        isGrandTotal || isSubtotal || row.hasChildren ? 'font-semibold' : 'font-normal';

      const valueCellsHtml = flattenedCols
        .map((col) => {
          const isColTotal = col.kind === 'grandTotal';
          const isColSub = col.kind === 'subtotal';

          return effectiveValues
            .map((vf) => {
              const cell = cells[row.key]?.[col.key]?.[vf.id];
              const formatted = formatPivotValue(cell?.display ?? null, vf);
              const cellEmphasis =
                isGrandTotal || isColTotal || isSubtotal || isColSub
                  ? 'font-semibold text-[#0F172A]'
                  : 'text-[#1E293B]';
              const cellBg =
                isGrandTotal
                  ? ''
                  : isColTotal || isColSub
                  ? 'bg-[#F8FAFC]'
                  : '';

              return `
                <td
                  data-drill-row="${escapeHtml(row.key)}"
                  data-drill-col="${escapeHtml(col.key)}"
                  data-drill-val="${escapeHtml(vf.id)}"
                  title="Click to inspect ${cell?.count || 0} source records"
                  class="${cellBg} ${cellEmphasis} border-b border-r border-[#E2E8F0] px-3 py-1.5 text-right font-mono tabular-nums whitespace-nowrap cursor-pointer hover:bg-[#DCFCE7]/50 transition-colors"
                >
                  ${escapeHtml(formatted)}
                </td>
              `;
            })
            .join('');
        })
        .join('');

      return `
        <tr class="h-9 ${rowBg}">
          <td
            style="padding-left: ${indentPx}px"
            class="sticky left-0 z-10 ${stickyCellBg} border-b border-r border-[#CBD5E1] pr-3 py-1.5 text-left whitespace-nowrap ${rowLabelFont} text-[#0F172A]"
          >
            <div class="flex items-center">
              ${toggleBtn}
              <span>${escapeHtml(row.label)}</span>
            </div>
          </td>
          ${valueCellsHtml}
        </tr>
      `;
    })
    .join('');

  dom.pivotTableEl.innerHTML = `<thead class="sticky top-0 z-20">${theadRowsHtml}</thead><tbody>${tbodyRowsHtml}</tbody>`;
}

function renderRawDataView() {
  if (!state.dataset) return;
  const { fields, rows } = state.dataset;

  dom.schemaCountMeta.textContent = `${fields.length} columns detected`;
  dom.schemaTableEl.innerHTML = `
    <thead class="bg-[#F1F5F9] sticky top-0">
      <tr>
        <th class="px-3 py-2 text-left font-semibold border-b border-r border-[#E2E8F0]">Field Name</th>
        <th class="px-3 py-2 text-left font-semibold border-b border-r border-[#E2E8F0]">Type</th>
        <th class="px-3 py-2 text-right font-semibold border-b border-r border-[#E2E8F0]">Distinct</th>
        <th class="px-3 py-2 text-right font-semibold border-b border-r border-[#E2E8F0]">Empty</th>
        <th class="px-3 py-2 text-right font-semibold border-b border-[#E2E8F0]">Min / Max</th>
      </tr>
    </thead>
    <tbody>
      ${fields
        .map(
          (f) => `
        <tr class="hover:bg-[#F8FAFC]">
          <td class="px-3 py-1.5 font-medium border-b border-r border-[#E2E8F0]">${escapeHtml(f.name)}</td>
          <td class="px-3 py-1.5 text-[#475569] border-b border-r border-[#E2E8F0]">${escapeHtml(f.type)}</td>
          <td class="px-3 py-1.5 text-right font-mono tabular-nums border-b border-r border-[#E2E8F0]">${f.distinctCount.toLocaleString()}</td>
          <td class="px-3 py-1.5 text-right font-mono tabular-nums border-b border-r border-[#E2E8F0]">${f.nullCount.toLocaleString()}</td>
          <td class="px-3 py-1.5 text-right font-mono tabular-nums text-[#475569] border-b border-[#E2E8F0]">${
            f.type === 'number' && f.minNumber !== null
              ? `${f.minNumber.toLocaleString()} / ${f.maxNumber.toLocaleString()}`
              : '—'
          }</td>
        </tr>
      `
        )
        .join('')}
    </tbody>
  `;

  const q = state.globalSearch.trim().toLowerCase();
  const filtered = q
    ? rows.filter((r) =>
        Object.values(r).some((v) => String(v ?? '').toLowerCase().includes(q))
      )
    : rows;

  const pageSize = 50;
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  if (state.rawPage > totalPages) state.rawPage = totalPages;
  const start = (state.rawPage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  dom.rawPageMeta.textContent = `Page ${state.rawPage} of ${totalPages} (${filtered.length.toLocaleString()} rows)`;
  dom.rawPrevPageBtn.disabled = state.rawPage <= 1;
  dom.rawNextPageBtn.disabled = state.rawPage >= totalPages;

  const colNames = fields.map((f) => f.name);
  const colTypes = new Map(fields.map((f) => [f.name, f.type]));

  dom.rawDataTableEl.innerHTML = `
    <thead class="bg-[#F1F5F9] sticky top-0">
      <tr>
        <th class="px-3 py-2 text-right font-semibold text-[#64748B] border-b border-r border-[#CBD5E1] w-12">#</th>
        ${colNames
          .map(
            (name) =>
              `<th class="px-3 py-2 ${
                colTypes.get(name) === 'number' ? 'text-right' : 'text-left'
              } font-semibold border-b border-r border-[#CBD5E1] whitespace-nowrap">${escapeHtml(name)}</th>`
          )
          .join('')}
      </tr>
    </thead>
    <tbody>
      ${pageRows
        .map(
          (row, i) => `
        <tr class="hover:bg-[#F8FAFC]">
          <td class="px-3 py-1.5 text-right font-mono tabular-nums text-[#94A3B8] border-b border-r border-[#E2E8F0]">${
            start + i + 1
          }</td>
          ${colNames
            .map((name) => {
              const isNum = colTypes.get(name) === 'number';
              return `<td class="px-3 py-1.5 ${
                isNum ? 'text-right font-mono tabular-nums' : 'text-left'
              } border-b border-r border-[#E2E8F0] whitespace-nowrap">${escapeHtml(
                row[name] ?? ''
              )}</td>`;
            })
            .join('')}
        </tr>
      `
        )
        .join('')}
    </tbody>
  `;
}

function renderAll() {
  renderDhis2ShellChrome();
  renderFavoritesDropdown();
  renderStatusChrome();
  renderFieldBuilder();
  renderWorkspaceView();
}

// ============================================================================
// Modals: App Shell Packaging, Filter Checklist & Cell Drill-Down
// ============================================================================
function openManifestModal() {
  dom.manifestModalBackdrop.classList.remove('hidden');
}

function closeManifestModal() {
  dom.manifestModalBackdrop.classList.add('hidden');
}

function openFilterModal(fieldName) {
  if (!state.dataset || !state.pivotConfig) return;
  const schema = state.dataset.fields.find((f) => f.name === fieldName);
  if (!schema) return;

  const existing = state.pivotConfig.filters.find((f) => f.field === fieldName);
  state.filterModal.field = fieldName;
  state.filterModal.excludedDraft = new Set(existing ? existing.excludedValues : []);
  state.filterModal.search = '';

  dom.filterModalTitle.textContent = `Filter: ${fieldName}`;
  dom.filterValueSearch.value = '';
  renderFilterChecklist();
  dom.filterModalBackdrop.classList.remove('hidden');
  dom.filterValueSearch.focus();
}

function closeFilterModal() {
  dom.filterModalBackdrop.classList.add('hidden');
  state.filterModal.field = null;
}

function renderFilterChecklist() {
  const fieldName = state.filterModal.field;
  if (!fieldName || !state.dataset) return;
  const schema = state.dataset.fields.find((f) => f.name === fieldName);
  if (!schema) return;

  const allValues = [...schema.distinctValues];
  if (schema.nullCount > 0 && !allValues.includes('(Blank)')) {
    allValues.push('(Blank)');
  }

  const q = state.filterModal.search.trim().toLowerCase();
  const visible = q ? allValues.filter((v) => v.toLowerCase().includes(q)) : allValues;
  const selectedTotal = allValues.length - state.filterModal.excludedDraft.size;

  dom.filterSelectedCount.textContent = `${selectedTotal} / ${allValues.length} selected`;

  dom.filterChecklistBody.innerHTML = visible
    .map((val) => {
      const checked = !state.filterModal.excludedDraft.has(val);
      return `
        <label class="flex items-center gap-2.5 px-2 py-1.5 rounded-sm hover:bg-[#F8FAFC] cursor-pointer">
          <input type="checkbox" data-filter-val="${escapeHtml(val)}" class="accent-[#15803D] w-4 h-4 shrink-0" ${
        checked ? 'checked' : ''
      } />
          <span class="truncate text-[#0F172A]">${escapeHtml(val)}</span>
        </label>
      `;
    })
    .join('');
}

function openCellDrillDown(rowKey, colKey, valueId) {
  if (!state.dataset || !state.lastPivotResult) return;
  const cell = state.lastPivotResult.cells[rowKey]?.[colKey]?.[valueId];
  if (!cell) return;

  const rowItem = state.lastPivotResult.flattenedRows.find((r) => r.key === rowKey);
  const colItem = state.lastPivotResult.flattenedCols.find((c) => c.key === colKey);
  const vf = state.lastPivotResult.effectiveValues.find((v) => v.id === valueId);

  const rowLabel = rowItem ? rowItem.label : 'Rows';
  const colLabel = colItem ? colItem.pathLabels.join(' / ') : 'Columns';
  const metricLabel = vf ? getMetricHeaderTitle(vf) : 'Metric';
  const formatted = vf ? formatPivotValue(cell.display, vf) : '';

  const matchedRows = cell.rowIndices.map((idx) => state.dataset.rows[idx]);
  state.drillDown.title = `${rowLabel} × ${colLabel} · ${metricLabel}: ${formatted} (${matchedRows.length} records)`;
  state.drillDown.rows = matchedRows;

  dom.drillDownSubtitle.textContent = state.drillDown.title;

  const colNames = state.dataset.fields.map((f) => f.name);
  const previewRows = matchedRows.slice(0, 500);
  dom.drillDownTableEl.innerHTML = `
    <thead class="bg-[#F1F5F9] sticky top-0">
      <tr>
        ${colNames
          .map(
            (name) =>
              `<th class="px-3 py-2 text-left font-semibold border-b border-r border-[#CBD5E1] whitespace-nowrap">${escapeHtml(
                name
              )}</th>`
          )
          .join('')}
      </tr>
    </thead>
    <tbody>
      ${previewRows
        .map(
          (r) => `
        <tr class="hover:bg-[#F8FAFC]">
          ${colNames
            .map(
              (name) =>
                `<td class="px-3 py-1.5 border-b border-r border-[#E2E8F0] whitespace-nowrap">${escapeHtml(
                  r[name] ?? ''
                )}</td>`
            )
            .join('')}
        </tr>
      `
        )
        .join('')}
    </tbody>
  `;

  dom.drillDownBackdrop.classList.remove('hidden');
}

function closeDrillDown() {
  dom.drillDownBackdrop.classList.add('hidden');
}

// ============================================================================
// Event Wiring
// ============================================================================
function wireEvents() {
  // Connection Gate events
  dom.gateBackToAppBtn.addEventListener('click', () => {
    if (state.dhis2.connected) setShellPhase('app');
  });

  document.querySelectorAll('.preset-dhis2-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      dom.dhis2BaseUrlInput.value = btn.getAttribute('data-preset-dhis2') || '';
    });
  });

  dom.authModeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      updateConnectAuthTab(btn.getAttribute('data-auth-mode') || 'basic');
    });
  });

  dom.dhis2ConnectForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    dom.connectGateError.classList.add('hidden');
    const baseUrl = normalizeBaseUrl(dom.dhis2BaseUrlInput.value);
    if (!baseUrl) {
      dom.connectGateError.textContent = 'Please enter a valid DHIS2 server URL.';
      dom.connectGateError.classList.remove('hidden');
      return;
    }

    dom.submitConnectDhis2Btn.disabled = true;
    dom.submitConnectDhis2Btn.textContent = 'Connecting to DHIS2...';

    try {
      const urlParams = new URLSearchParams(window.location.search);
      const queryFavoriteId = urlParams.get('favorite') || '';

      await performDhis2Connect(
        {
          transport: 'proxy',
          baseUrl,
          authType: state.connectAuthTab,
          username: dom.dhis2UsernameInput.value.trim(),
          password: dom.dhis2PasswordInput.value,
          apiToken: dom.dhis2TokenInput.value.trim(),
        },
        queryFavoriteId
      );

      // Clear secret inputs from DOM after reading into active memory
      dom.dhis2PasswordInput.value = '';
      dom.dhis2TokenInput.value = '';
    } catch (err) {
      dom.connectGateError.textContent =
        err instanceof Error ? err.message : 'Unable to connect to the DHIS2 server.';
      dom.connectGateError.classList.remove('hidden');
    } finally {
      dom.submitConnectDhis2Btn.disabled = false;
      dom.submitConnectDhis2Btn.textContent = 'Sign in to DHIS2';
    }
  });

  // Header Navigation
  dom.navTabBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeTab = btn.getAttribute('data-nav-tab') || 'pivot';
      renderAll();
    });
  });

  dom.openManifestNavBtn.addEventListener('click', openManifestModal);

  // Native DHIS2 Apps Menu popover
  dom.dhis2AppsBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    dom.dhis2ProfilePopover.classList.add('hidden');
    const willOpen = dom.dhis2AppsPopover.classList.contains('hidden');
    dom.dhis2AppsPopover.classList.toggle('hidden');
    if (willOpen) {
      setTimeout(() => dom.dhis2AppsSearchInput.focus(), 30);
    }
  });

  dom.dhis2AppsSearchInput.addEventListener('input', (e) => {
    state.dhis2.appsSearch = e.target.value;
    renderNativeAppsMenuGrid();
  });

  // Native DHIS2 Profile popover
  dom.dhis2ProfileBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    dom.dhis2AppsPopover.classList.add('hidden');
    dom.dhis2ProfilePopover.classList.toggle('hidden');
  });

  dom.profileSwitchInstanceBtn.addEventListener('click', () => {
    dom.dhis2ProfilePopover.classList.add('hidden');
    dom.connectGateError.classList.add('hidden');
    setShellPhase('gate');
  });

  dom.profileDisconnectBtn.addEventListener('click', disconnectDhis2);

  // Event Favorites dropdown & reload
  dom.eventFavoriteSelect.addEventListener('change', (e) => {
    const id = e.target.value;
    if (!id) return;
    loadDhis2EventFavorite(id);
  });

  dom.refreshFavoritesBtn.addEventListener('click', () => {
    if (state.dhis2.connected) {
      loadEventFavoritesList();
    }
  });

  // DHIS2 Analytics Mode Switcher (Aggregate vs Raw Events)
  dom.dhis2ModeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.getAttribute('data-dhis2-mode');
      if (state.dhis2.activeFavorite && mode) {
        loadDhis2EventFavorite(
          state.dhis2.activeFavorite.id,
          state.dhis2.activeFavorite._resource,
          mode
        );
      }
    });
  });

  // Manifest modal
  dom.closeManifestModalBtn.addEventListener('click', closeManifestModal);
  dom.manifestModalBackdrop.addEventListener('click', (e) => {
    if (e.target === dom.manifestModalBackdrop) closeManifestModal();
  });

  // Export Standalone HTML
  dom.exportHtmlBtn.addEventListener('click', () => {
    if (!state.dataset || !state.pivotConfig) return;
    const html = generateStandalonePivotHtml(state.dataset, state.pivotConfig, {
      chartType: state.chartType,
    });
    const safeName = (state.dataset.sourceName || 'pivotsheet-dhis2')
      .replace(/[^a-z0-9-_]+/gi, '-')
      .toLowerCase();
    downloadBlob(html, `${safeName}-standalone.html`, 'text/html;charset=utf-8');
  });

  dom.globalSearchInput.addEventListener('input', (e) => {
    state.globalSearch = e.target.value;
    state.rawPage = 1;
    renderWorkspaceView();
  });

  dom.layoutModeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.layoutMode = btn.getAttribute('data-layout-mode') || 'table';
      renderStatusChrome();
      renderWorkspaceView();
    });
  });

  dom.chartTypeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.chartType = btn.getAttribute('data-chart-type') || 'bar';
      renderStatusChrome();
      renderWorkspaceView();
    });
  });

  dom.chartMetricSelect.addEventListener('change', (e) => {
    state.chartMetricId = e.target.value;
    renderWorkspaceView();
  });

  // Totals popover
  dom.totalsMenuBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    dom.totalsMenuPopover.classList.toggle('hidden');
  });

  document.addEventListener('click', (e) => {
    if (
      !dom.totalsMenuPopover.classList.contains('hidden') &&
      !dom.totalsMenuPopover.contains(e.target) &&
      e.target !== dom.totalsMenuBtn
    ) {
      dom.totalsMenuPopover.classList.add('hidden');
    }
    if (
      !dom.dhis2AppsPopover.classList.contains('hidden') &&
      !dom.dhis2AppsPopover.contains(e.target) &&
      !dom.dhis2AppsBtn.contains(e.target)
    ) {
      dom.dhis2AppsPopover.classList.add('hidden');
    }
    if (
      !dom.dhis2ProfilePopover.classList.contains('hidden') &&
      !dom.dhis2ProfilePopover.contains(e.target) &&
      !dom.dhis2ProfileBtn.contains(e.target)
    ) {
      dom.dhis2ProfilePopover.classList.add('hidden');
    }
  });

  [
    ['optRowSubtotals', 'showRowSubtotals'],
    ['optColSubtotals', 'showColSubtotals'],
    ['optColGrandTotal', 'showColGrandTotal'],
    ['optRowGrandTotal', 'showRowGrandTotal'],
  ].forEach(([domKey, cfgKey]) => {
    dom[domKey].addEventListener('change', (e) => {
      if (!state.pivotConfig) return;
      state.pivotConfig[cfgKey] = Boolean(e.target.checked);
      renderWorkspaceView();
    });
  });

  dom.expandAllBtn.addEventListener('click', () => {
    if (!state.pivotConfig || !state.lastPivotResult) return;
    state.pivotConfig.expandedRowKeys = collectExpandableKeys(state.lastPivotResult.rowTree);
    state.pivotConfig.expandedColKeys = collectExpandableKeys(state.lastPivotResult.colTree);
    renderWorkspaceView();
  });

  dom.collapseAllBtn.addEventListener('click', () => {
    if (!state.pivotConfig) return;
    state.pivotConfig.expandedRowKeys = [];
    state.pivotConfig.expandedColKeys = [];
    renderWorkspaceView();
  });

  dom.exportCsvBtn.addEventListener('click', () => {
    if (!state.lastPivotResult) return;
    const csv = exportPivotToCsv(state.lastPivotResult);
    downloadBlob(csv, 'pivotsheet-dhis2-export.csv', 'text/csv;charset=utf-8');
  });

  dom.dismissErrorBtn.addEventListener('click', clearError);

  dom.fieldSearchInput.addEventListener('input', (e) => {
    state.fieldSearch = e.target.value;
    renderFieldBuilder();
  });

  // Field pool drags & quick-add clicks
  dom.fieldsPool.addEventListener('dragstart', (e) => {
    const item = e.target.closest('.field-pool-item');
    if (!item) return;
    state.dragPayload = {
      source: 'pool',
      field: item.getAttribute('data-field'),
    };
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copyMove';
  });

  dom.fieldsPool.addEventListener('click', (e) => {
    const addBtn = e.target.closest('[data-quick-add]');
    if (addBtn) {
      addFieldToZone(addBtn.getAttribute('data-field'), addBtn.getAttribute('data-quick-add'));
      return;
    }
    const filterBtn = e.target.closest('[data-open-filter]');
    if (filterBtn) {
      openFilterModal(filterBtn.getAttribute('data-open-filter'));
    }
  });

  // Drop zones drag & drop + chip actions
  dom.dropZones.forEach((zoneEl) => {
    const zoneName = zoneEl.getAttribute('data-zone');

    zoneEl.addEventListener('dragover', (e) => {
      e.preventDefault();
      zoneEl.classList.add('drop-zone-active');
    });

    zoneEl.addEventListener('dragleave', (e) => {
      if (!zoneEl.contains(e.relatedTarget)) {
        zoneEl.classList.remove('drop-zone-active');
      }
    });

    zoneEl.addEventListener('drop', (e) => {
      e.preventDefault();
      zoneEl.classList.remove('drop-zone-active');
      if (!state.dragPayload) return;

      const targetChip = e.target.closest('.zone-chip');
      const insertIndex = targetChip ? Number(targetChip.getAttribute('data-index')) : -1;

      if (state.dragPayload.source === 'pool') {
        addFieldToZone(state.dragPayload.field, zoneName, insertIndex);
      } else if (state.dragPayload.source === 'zone') {
        transferZoneItem(
          state.dragPayload.fromZone,
          state.dragPayload.fromIndex,
          zoneName,
          insertIndex
        );
      }
      state.dragPayload = null;
    });

    zoneEl.addEventListener('dragstart', (e) => {
      const chip = e.target.closest('.zone-chip');
      if (!chip) return;
      state.dragPayload = {
        source: 'zone',
        fromZone: chip.getAttribute('data-zone'),
        fromIndex: Number(chip.getAttribute('data-index')),
        field: chip.getAttribute('data-field'),
      };
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    });

    zoneEl.addEventListener('click', (e) => {
      const rmBtn = e.target.closest('[data-remove-zone]');
      if (rmBtn) {
        removeFromZone(
          rmBtn.getAttribute('data-remove-zone'),
          Number(rmBtn.getAttribute('data-index'))
        );
        return;
      }
      const upBtn = e.target.closest('[data-move-up]');
      if (upBtn) {
        const idx = Number(upBtn.getAttribute('data-index'));
        moveWithinZone(upBtn.getAttribute('data-move-up'), idx, idx - 1);
        return;
      }
      const downBtn = e.target.closest('[data-move-down]');
      if (downBtn) {
        const idx = Number(downBtn.getAttribute('data-index'));
        moveWithinZone(downBtn.getAttribute('data-move-down'), idx, idx + 1);
        return;
      }
      const filterBtn = e.target.closest('[data-open-filter]');
      if (filterBtn) {
        openFilterModal(filterBtn.getAttribute('data-open-filter'));
      }
    });

    zoneEl.addEventListener('change', (e) => {
      const sel = e.target.closest('[data-val-prop]');
      if (!sel || !state.pivotConfig) return;
      const idx = Number(sel.getAttribute('data-index'));
      const prop = sel.getAttribute('data-val-prop');
      const vf = state.pivotConfig.values[idx];
      if (!vf) return;
      vf[prop] = sel.value;
      renderWorkspaceView();
    });
  });

  // Pivot Table Event Delegation
  dom.pivotTableEl.addEventListener('click', (e) => {
    const toggleRowBtn = e.target.closest('[data-toggle-row]');
    if (toggleRowBtn) {
      e.stopPropagation();
      toggleRowNode(toggleRowBtn.getAttribute('data-toggle-row'));
      return;
    }

    const toggleColBtn = e.target.closest('[data-toggle-col]');
    if (toggleColBtn) {
      e.stopPropagation();
      toggleColNode(toggleColBtn.getAttribute('data-toggle-col'));
      return;
    }

    const sortTh = e.target.closest('[data-sort-target]');
    if (sortTh) {
      cycleSort(
        sortTh.getAttribute('data-sort-target'),
        sortTh.getAttribute('data-sort-col') || '',
        sortTh.getAttribute('data-sort-val') || ''
      );
      return;
    }

    const drillTd = e.target.closest('[data-drill-row]');
    if (drillTd) {
      openCellDrillDown(
        drillTd.getAttribute('data-drill-row'),
        drillTd.getAttribute('data-drill-col'),
        drillTd.getAttribute('data-drill-val')
      );
    }
  });

  // Raw data pagination
  dom.rawPrevPageBtn.addEventListener('click', () => {
    if (state.rawPage > 1) {
      state.rawPage--;
      renderRawDataView();
    }
  });
  dom.rawNextPageBtn.addEventListener('click', () => {
    state.rawPage++;
    renderRawDataView();
  });

  // Filter modal
  dom.closeFilterModalBtn.addEventListener('click', closeFilterModal);
  dom.cancelFilterBtn.addEventListener('click', closeFilterModal);
  dom.filterModalBackdrop.addEventListener('click', (e) => {
    if (e.target === dom.filterModalBackdrop) closeFilterModal();
  });
  dom.filterValueSearch.addEventListener('input', (e) => {
    state.filterModal.search = e.target.value;
    renderFilterChecklist();
  });
  dom.filterChecklistBody.addEventListener('change', (e) => {
    const cb = e.target.closest('[data-filter-val]');
    if (!cb) return;
    const val = cb.getAttribute('data-filter-val');
    if (cb.checked) state.filterModal.excludedDraft.delete(val);
    else state.filterModal.excludedDraft.add(val);
    renderFilterChecklist();
  });
  dom.filterSelectAllBtn.addEventListener('click', () => {
    state.filterModal.excludedDraft.clear();
    renderFilterChecklist();
  });
  dom.filterClearAllBtn.addEventListener('click', () => {
    const schema = state.dataset?.fields.find((f) => f.name === state.filterModal.field);
    if (!schema) return;
    const all = [...schema.distinctValues];
    if (schema.nullCount > 0 && !all.includes('(Blank)')) all.push('(Blank)');
    state.filterModal.excludedDraft = new Set(all);
    renderFilterChecklist();
  });
  dom.applyFilterBtn.addEventListener('click', () => {
    if (!state.pivotConfig || !state.filterModal.field) return;
    const fieldName = state.filterModal.field;
    const excluded = Array.from(state.filterModal.excludedDraft);
    const existingIdx = state.pivotConfig.filters.findIndex((f) => f.field === fieldName);

    if (excluded.length === 0) {
      if (existingIdx >= 0) state.pivotConfig.filters.splice(existingIdx, 1);
    } else if (existingIdx >= 0) {
      state.pivotConfig.filters[existingIdx].excludedValues = excluded;
    } else {
      state.pivotConfig.filters.push({ field: fieldName, excludedValues: excluded });
    }
    closeFilterModal();
    renderAll();
  });

  // Drill-down drawer
  dom.closeDrillDownBtn.addEventListener('click', closeDrillDown);
  dom.drillDownBackdrop.addEventListener('click', (e) => {
    if (e.target === dom.drillDownBackdrop) closeDrillDown();
  });
  dom.exportDrillDownCsvBtn.addEventListener('click', () => {
    if (!state.dataset || state.drillDown.rows.length === 0) return;
    const cols = state.dataset.fields.map((f) => f.name);
    const esc = (v) => {
      const s = String(v ?? '');
      return s.includes(',') || s.includes('"') || s.includes('\n')
        ? `"${s.replace(/"/g, '""')}"`
        : s;
    };
    const lines = [
      cols.map(esc).join(','),
      ...state.drillDown.rows.map((r) => cols.map((c) => esc(r[c])).join(',')),
    ];
    downloadBlob(lines.join('\n'), 'pivotsheet-cell-records.csv', 'text/csv;charset=utf-8');
  });

  // Responsive SVG chart resize
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (
        state.shellPhase === 'app' &&
        state.activeTab === 'pivot' &&
        state.layoutMode === 'chart' &&
        state.lastPivotResult
      ) {
        renderPivotChart({
          stageEl: dom.chartStage,
          legendEl: dom.chartLegend,
          subtitleEl: dom.chartSubtitle,
          result: state.lastPivotResult,
          chartType: state.chartType,
          metricId: state.chartMetricId || state.lastPivotResult.effectiveValues[0]?.id,
        });
      }
    }, 120);
  });

  // Close overlays on Escape
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeManifestModal();
      closeFilterModal();
      closeDrillDown();
      dom.totalsMenuPopover.classList.add('hidden');
      dom.dhis2AppsPopover.classList.add('hidden');
      dom.dhis2ProfilePopover.classList.add('hidden');
    }
  });
}

// ============================================================================
// Native-style DHIS2 App Shell Bootstrap (App loads ONLY after DHIS2 connection)
// ============================================================================
async function bootstrapAppShell() {
  wireEvents();
  setShellPhase('boot');

  const urlParams = new URLSearchParams(window.location.search);
  const queryDhis2Url = urlParams.get('dhis2Url') || '';
  const queryFavoriteId = urlParams.get('favorite') || '';

  // 1) Check if running natively inside a live DHIS2 server (/api/apps/...)
  dom.dhis2BootStatusText.textContent = 'Checking DHIS2 host session...';
  const nativeCheck = await detectNativeDhis2Host();
  if (nativeCheck.detected) {
    try {
      dom.dhis2BootStatusText.textContent = 'Loading DHIS2 App Shell...';
      await performDhis2Connect(
        {
          transport: 'native',
          baseUrl: nativeCheck.baseUrl,
          authType: 'none',
        },
        queryFavoriteId
      );
      return;
    } catch {
      // fall through to env check or login gate
    }
  }

  // 2) Check optional server-side DHIS2 env configuration
  const envCfg = await fetchServerEnvConfig();
  state.dhis2.envConfig = envCfg;
  if (envCfg.configured && envCfg.baseUrl) {
    try {
      dom.dhis2BootStatusText.textContent = `Connecting to ${envCfg.baseUrl}...`;
      await performDhis2Connect(
        {
          transport: 'proxy',
          baseUrl: envCfg.baseUrl,
          authType: 'env',
        },
        queryFavoriteId
      );
      return;
    } catch (err) {
      dom.connectGateError.textContent = `Configured DHIS2 server could not connect automatically: ${
        err instanceof Error ? err.message : 'Check credentials'
      }`;
      dom.connectGateError.classList.remove('hidden');
    }
  }

  // 3) Show DHIS2 Server Connection Gate (app loads only after connecting to DHIS2)
  if (queryDhis2Url) {
    dom.dhis2BaseUrlInput.value = queryDhis2Url;
  }
  setShellPhase('gate');
}

bootstrapAppShell();
