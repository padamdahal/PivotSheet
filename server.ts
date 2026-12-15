import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import zlib from 'zlib';
import * as XLSX from 'xlsx';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MAX_BYTES = 15 * 1024 * 1024; // 15MB
const FETCH_TIMEOUT_MS = 25000;
const MAX_REDIRECTS = 3;

interface RetailOrder {
  OrderID: string;
  OrderDate: string;
  Quarter: string;
  Region: string;
  Country: string;
  Category: string;
  SubCategory: string;
  Channel: string;
  Segment: string;
  Units: number;
  UnitPrice: number;
  Revenue: number;
  Cost: number;
  Profit: number;
  DiscountPct: number;
}

function buildRetailOrdersSample(): RetailOrder[] {
  const regions: Array<{ region: string; countries: string[] }> = [
    { region: 'North America', countries: ['United States', 'Canada'] },
    { region: 'Europe', countries: ['Germany', 'United Kingdom', 'France'] },
    { region: 'Asia Pacific', countries: ['Japan', 'Singapore', 'Australia'] },
  ];
  const catalog: Array<{ category: string; subs: Array<{ name: string; price: number; margin: number }> }> = [
    {
      category: 'Hardware',
      subs: [
        { name: 'Workstations', price: 1850, margin: 0.34 },
        { name: 'Displays', price: 540, margin: 0.38 },
        { name: 'Docking Hubs', price: 210, margin: 0.45 },
      ],
    },
    {
      category: 'Software',
      subs: [
        { name: 'Analytics Suite', price: 960, margin: 0.78 },
        { name: 'Security Licenses', price: 420, margin: 0.74 },
      ],
    },
    {
      category: 'Services',
      subs: [
        { name: 'Onboarding', price: 1200, margin: 0.56 },
        { name: 'Managed Support', price: 680, margin: 0.62 },
      ],
    },
  ];
  const channels = ['Direct Sales', 'Partner Reseller', 'Online Store'];
  const segments = ['Enterprise', 'Mid-Market', 'SMB'];
  const quarters = ['2026-Q1', '2026-Q2', '2026-Q3', '2026-Q4'];
  const quarterMonths: Record<string, string[]> = {
    '2026-Q1': ['01', '02', '03'],
    '2026-Q2': ['04', '05', '06'],
    '2026-Q3': ['07', '08', '09'],
    '2026-Q4': ['10', '11', '12'],
  };

  const rows: RetailOrder[] = [];
  let seq = 1001;

  for (let qIdx = 0; qIdx < quarters.length; qIdx++) {
    const quarter = quarters[qIdx];
    const months = quarterMonths[quarter];
    for (const reg of regions) {
      for (const country of reg.countries) {
        for (const cat of catalog) {
          for (const sub of cat.subs) {
            const channel = channels[(seq + qIdx) % channels.length];
            const segment = segments[(seq + country.length) % segments.length];
            const units = 2 + ((seq * 7 + qIdx * 3) % 18);
            const discountPct = (seq % 4) * 5;
            const gross = units * sub.price;
            const revenue = Math.round(gross * (1 - discountPct / 100) * 100) / 100;
            const cost = Math.round(revenue * (1 - sub.margin) * 100) / 100;
            const profit = Math.round((revenue - cost) * 100) / 100;
            const month = months[seq % months.length];
            const day = String(1 + ((seq * 3) % 27)).padStart(2, '0');

            rows.push({
              OrderID: `ORD-${seq}`,
              OrderDate: `2026-${month}-${day}`,
              Quarter: quarter,
              Region: reg.region,
              Country: country,
              Category: cat.category,
              SubCategory: sub.name,
              Channel: channel,
              Segment: segment,
              Units: units,
              UnitPrice: sub.price,
              Revenue: revenue,
              Cost: cost,
              Profit: profit,
              DiscountPct: discountPct,
            });
            seq++;
          }
        }
      }
    }
  }
  return rows;
}

function buildSaasMetricsCsv(): string {
  const headers = [
    'Month',
    'Region',
    'PlanTier',
    'Segment',
    'AcquisitionChannel',
    'Customers',
    'Seats',
    'MRR',
    'ARR',
    'ChurnMRR',
    'ExpansionMRR',
  ];
  const months = ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'];
  const regions = ['Americas', 'EMEA', 'APAC'];
  const plans: Array<{ name: string; pricePerSeat: number }> = [
    { name: 'Starter', pricePerSeat: 18 },
    { name: 'Growth', pricePerSeat: 42 },
    { name: 'Enterprise', pricePerSeat: 85 },
  ];
  const segments = ['Startup', 'Mid-Market', 'Enterprise'];
  const channels = ['Organic Search', 'Outbound', 'Partner'];

  const lines: string[] = [headers.join(',')];
  let seed = 13;

  for (let mIdx = 0; mIdx < months.length; mIdx++) {
    const month = months[mIdx];
    for (const region of regions) {
      for (let pIdx = 0; pIdx < plans.length; pIdx++) {
        const plan = plans[pIdx];
        const segment = segments[pIdx];
        for (const channel of channels) {
          seed += 5;
          const growthFactor = 1 + mIdx * 0.08;
          const regionFactor = region === 'Americas' ? 1.35 : region === 'EMEA' ? 1.0 : 0.78;
          const customers = Math.max(3, Math.round((8 + (seed % 19)) * growthFactor * regionFactor));
          const seatsPerCust = pIdx === 0 ? 4 : pIdx === 1 ? 16 : 54;
          const seats = customers * (seatsPerCust + (seed % 5));
          const mrr = Math.round(seats * plan.pricePerSeat);
          const arr = mrr * 12;
          const churnMrr = Math.round(mrr * (0.015 + ((seed % 4) * 0.005)));
          const expansionMrr = Math.round(mrr * (0.035 + ((seed % 5) * 0.008)));

          lines.push(
            [
              month,
              region,
              plan.name,
              segment,
              channel,
              customers,
              seats,
              mrr,
              arr,
              churnMrr,
              expansionMrr,
            ].join(',')
          );
        }
      }
    }
  }
  return lines.join('\n');
}

function buildSupplyChainXlsxBuffer(): Buffer {
  const wb = XLSX.utils.book_new();

  const hubs = ['Rotterdam', 'Singapore', 'Los Angeles', 'Savannah'];
  const modes = ['Ocean Freight', 'Air Express', 'Rail Intermodal'];
  const productLines = ['Industrial Sensors', 'Precision Valves', 'Lithium Modules', 'Control Panels'];
  const carriers = ['Maersk Line', 'DHL Global', 'Kuehne+Nagel'];
  const statuses = ['Delivered', 'In Transit', 'Customs Cleared'];

  const shipments: Array<Record<string, unknown>> = [];
  for (let i = 0; i < 120; i++) {
    const hub = hubs[i % hubs.length];
    const mode = modes[(i + Math.floor(i / 4)) % modes.length];
    const product = productLines[(i * 3) % productLines.length];
    const carrier = carriers[(i + 1) % carriers.length];
    const status = statuses[(i * 2) % statuses.length];
    const month = String(1 + (i % 6)).padStart(2, '0');
    const weightKg = 420 + ((i * 137) % 3800);
    const ratePerKg = mode === 'Air Express' ? 4.8 : mode === 'Rail Intermodal' ? 1.9 : 1.15;
    const freightCost = Math.round(weightKg * ratePerKg * 100) / 100;
    const transitDays = mode === 'Air Express' ? 3 + (i % 3) : mode === 'Rail Intermodal' ? 11 + (i % 6) : 18 + (i % 12);
    const delayDays = status === 'Customs Cleared' ? 1 + (i % 4) : i % 5 === 0 ? 2 : 0;

    shipments.push({
      ShipmentID: `SHP-${4000 + i}`,
      ShipMonth: `2026-${month}`,
      OriginHub: hub,
      TransportMode: mode,
      Carrier: carrier,
      ProductLine: product,
      Status: status,
      WeightKg: weightKg,
      FreightCostUSD: freightCost,
      TransitDays: transitDays,
      DelayDays: delayDays,
    });
  }

  const inventory: Array<Record<string, unknown>> = [];
  for (let i = 0; i < 48; i++) {
    const hub = hubs[i % hubs.length];
    const product = productLines[Math.floor(i / hubs.length) % productLines.length];
    const quarter = `2026-Q${1 + (i % 4)}`;
    const onHand = 120 + ((i * 43) % 650);
    const reorderPoint = 180;
    const unitValue = product === 'Lithium Modules' ? 410 : product === 'Control Panels' ? 290 : 145;

    inventory.push({
      SKU: `SKU-${200 + i}`,
      Quarter: quarter,
      Warehouse: hub,
      ProductLine: product,
      OnHandUnits: onHand,
      ReorderPoint: reorderPoint,
      UnitCostUSD: unitValue,
      StockValueUSD: onHand * unitValue,
    });
  }

  const ws1 = XLSX.utils.json_to_sheet(shipments);
  const ws2 = XLSX.utils.json_to_sheet(inventory);
  XLSX.utils.book_append_sheet(wb, ws1, 'Shipments');
  XLSX.utils.book_append_sheet(wb, ws2, 'Warehouse_Inventory');

  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

function buildDhis2EventAnalyticsSample() {
  const districts = [
    { uid: 'O6uvpzGd5pu', name: 'Bo' },
    { uid: 'fdc6uOvgoji', name: 'Bombali' },
    { uid: 'lc3eMKXaEfw', name: 'Bonthe' },
    { uid: 'jUb8gELQApl', name: 'Kailahun' },
    { uid: 'kJq2mPyFEHo', name: 'Kenema' },
  ];
  const periods = [
    { uid: '202601', name: 'January 2026' },
    { uid: '202602', name: 'February 2026' },
    { uid: '202603', name: 'March 2026' },
    { uid: '202604', name: 'April 2026' },
  ];
  const ageGroups = ['<5 years', '5-14 years', '15-49 years', '50+ years'];
  const genders = ['Female', 'Male'];
  const outcomes = ['Confirmed Positive', 'Negative', 'Referred'];

  const items: Record<string, { name: string }> = {};
  districts.forEach((d) => {
    items[d.uid] = { name: d.name };
  });
  periods.forEach((p) => {
    items[p.uid] = { name: p.name };
  });

  const rows: string[][] = [];
  let seq = 1;
  for (const p of periods) {
    for (const d of districts) {
      for (const age of ageGroups) {
        for (const gender of genders) {
          const outcome = outcomes[(seq + d.name.length) % outcomes.length];
          const cases = 4 + ((seq * 11 + p.uid.charCodeAt(5)) % 34);
          const feverTemp = (37.2 + ((seq * 7) % 24) / 10).toFixed(1);
          rows.push([
            `EVT-${20000 + seq}`,
            p.uid,
            d.uid,
            age,
            gender,
            outcome,
            String(cases),
            feverTemp,
          ]);
          seq++;
        }
      }
    }
  }

  return {
    headers: [
      { name: 'psi', column: 'Event', valueType: 'TEXT', hidden: false, meta: false },
      { name: 'pe', column: 'Period', valueType: 'TEXT', hidden: false, meta: true },
      { name: 'ou', column: 'Organisation unit', valueType: 'TEXT', hidden: false, meta: true },
      { name: 'qrur9Dvnyt5', column: 'Age Group', valueType: 'TEXT', hidden: false, meta: false },
      { name: 'oZg33kd9taw', column: 'Gender', valueType: 'TEXT', hidden: false, meta: false },
      { name: 'F3ogKBuviRA', column: 'RDT Result', valueType: 'TEXT', hidden: false, meta: false },
      { name: 'value', column: 'Cases', valueType: 'NUMBER', hidden: false, meta: false },
      { name: 'vANAXwtLwcT', column: 'Body Temp (C)', valueType: 'NUMBER', hidden: false, meta: false },
    ],
    metaData: {
      items,
      dimensions: {
        pe: periods.map((p) => p.uid),
        ou: districts.map((d) => d.uid),
      },
    },
    rows,
    width: 8,
    height: rows.length,
  };
}

function isBlockedPrivateHostname(hostname: string): boolean {
  const clean = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    clean === 'localhost' ||
    clean === '127.0.0.1' ||
    clean === '::1' ||
    clean === '0.0.0.0' ||
    clean === 'metadata.google.internal' ||
    clean.endsWith('.local') ||
    clean.endsWith('.internal') ||
    clean.endsWith('.localhost')
  ) {
    return true;
  }

  // IPv6 private / link-local / IPv4-mapped loopback
  if (clean.includes(':')) {
    if (
      clean.startsWith('fc') ||
      clean.startsWith('fd') ||
      clean.startsWith('fe8') ||
      clean.startsWith('fe9') ||
      clean.startsWith('fea') ||
      clean.startsWith('feb') ||
      clean.startsWith('::ffff:127.') ||
      clean.startsWith('::ffff:10.') ||
      clean.startsWith('::ffff:192.168.') ||
      clean.startsWith('::ffff:169.254.')
    ) {
      return true;
    }
  }

  // Private IPv4 ranges
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(clean);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return true;
    }
  }
  return false;
}

function validateExternalUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL format. Include https:// or http://.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only HTTP and HTTPS URLs are supported.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Embedded credentials inside the URL are not permitted.');
  }
  if (isBlockedPrivateHostname(parsed.hostname)) {
    throw new Error('Fetching private or loopback network addresses is blocked.');
  }
  return parsed;
}

function urlMatchesEnvBase(targetUrl: URL, envBaseStr: string): boolean {
  if (!envBaseStr) return false;
  try {
    const envParsed = new URL(envBaseStr);
    if (targetUrl.origin !== envParsed.origin) return false;
    const envPath = envParsed.pathname.replace(/\/+$/, '');
    const targetPath = targetUrl.pathname.replace(/\/+$/, '');
    if (!envPath) return true;
    return targetPath === envPath || targetPath.startsWith(`${envPath}/`);
  } catch {
    return false;
  }
}

async function safeFetchWithRedirectValidation(
  initialUrl: URL,
  headers: Record<string, string>
): Promise<{ response: globalThis.Response; finalUrl: string }> {
  let currentUrl = initialUrl;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const response = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers,
      });

      if (response.status >= 300 && response.status < 400) {
        const loc = response.headers.get('location');
        if (!loc) {
          return { response, finalUrl: currentUrl.toString() };
        }
        const nextUrl = new URL(loc, currentUrl);
        if (nextUrl.protocol !== 'http:' && nextUrl.protocol !== 'https:') {
          throw new Error('Redirected to unsupported protocol.');
        }
        if (isBlockedPrivateHostname(nextUrl.hostname)) {
          throw new Error('Redirect to private network address was blocked.');
        }
        // Drop Authorization header if redirected to a different origin
        if (nextUrl.origin !== currentUrl.origin) {
          delete headers.Authorization;
        }
        currentUrl = nextUrl;
        continue;
      }

      return { response, finalUrl: currentUrl.toString() };
    }
    throw new Error('Too many redirects while fetching remote URL.');
  } finally {
    clearTimeout(timer);
  }
}

function detectFormatHint(
  urlStr: string,
  contentType: string,
  buffer: Buffer
): 'json' | 'csv' | 'xlsx' {
  const lowerCt = contentType.toLowerCase();
  const cleanUrl = urlStr.split('?')[0].toLowerCase();

  if (
    (buffer.length >= 2 && buffer[0] === 0x50 && buffer[1] === 0x4b) ||
    (buffer.length >= 4 && buffer[0] === 0xd0 && buffer[1] === 0xcf && buffer[2] === 0x11 && buffer[3] === 0xe0) ||
    lowerCt.includes('spreadsheetml') ||
    lowerCt.includes('ms-excel') ||
    cleanUrl.endsWith('.xlsx') ||
    cleanUrl.endsWith('.xls')
  ) {
    return 'xlsx';
  }

  if (lowerCt.includes('json') || cleanUrl.endsWith('.json')) {
    return 'json';
  }

  if (
    lowerCt.includes('csv') ||
    lowerCt.includes('tab-separated') ||
    cleanUrl.endsWith('.csv') ||
    cleanUrl.endsWith('.tsv')
  ) {
    return 'csv';
  }

  const snippet = buffer.subarray(0, 512).toString('utf8').trimStart();
  if (snippet.startsWith('{') || snippet.startsWith('[')) {
    return 'json';
  }
  return 'csv';
}

function sanitizeDhis2Endpoint(endpoint: unknown): string {
  if (typeof endpoint !== 'string') {
    throw new Error('DHIS2 endpoint must be a string.');
  }
  const trimmed = endpoint.trim();
  const isAllowedPath =
    trimmed.startsWith('/api/') ||
    trimmed === '/dhis-web-commons/menu/getModules.action' ||
    trimmed.startsWith('/dhis-web-commons/menu/getModules.action?');

  if (!isAllowedPath) {
    throw new Error('DHIS2 endpoint must start with /api/ or a permitted DHIS2 menu endpoint.');
  }
  if (
    trimmed.includes('..') ||
    trimmed.includes('://') ||
    trimmed.includes('@') ||
    /[\r\n]/.test(trimmed)
  ) {
    throw new Error('DHIS2 endpoint contains disallowed characters.');
  }
  return trimmed;
}

function collectDistFiles(dirPath: string, prefix = ''): Array<{ relPath: string; data: Buffer }> {
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  const results: Array<{ relPath: string; data: Buffer }> = [];
  for (const entry of entries) {
    const abs = path.join(dirPath, entry.name);
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      results.push(...collectDistFiles(abs, rel));
    } else if (entry.isFile()) {
      results.push({ relPath: rel, data: fs.readFileSync(abs) });
    }
  }
  return results;
}

function createZipBuffer(files: Array<{ relPath: string; data: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  const now = new Date();
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((now.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f);

  for (const file of files) {
    const nameBuf = Buffer.from(file.relPath.replace(/\\/g, '/'), 'utf8');
    const uncompressed = file.data;
    const compressed = zlib.deflateRawSync(uncompressed, { level: 9 });
    const crc = zlib.crc32(uncompressed) >>> 0;

    // Local file header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(8, 8); // deflate compression
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    // Central directory header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(8, 10); // deflate
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralSize = centralParts.reduce((sum, b) => sum + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Download ready-to-install DHIS2 App Management .zip package (manifest.webapp at zip root)
  app.get('/api/dhis2/download-app-zip', (_req: Request, res: Response) => {
    const distDir = path.resolve(__dirname, 'dist');
    const manifestPath = path.join(distDir, 'manifest.webapp');
    const indexPath = path.join(distDir, 'index.html');
    if (!fs.existsSync(manifestPath) || !fs.existsSync(indexPath)) {
      res.status(503).json({
        error: 'DHIS2 production bundle is not built yet. Run npm run build first.',
      });
      return;
    }

    try {
      const files = collectDistFiles(distDir);
      const zipBuffer = createZipBuffer(files);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="pivotsheet-dhis2-1.0.0.zip"');
      res.setHeader('Content-Length', String(zipBuffer.length));
      res.send(zipBuffer);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to package DHIS2 zip archive.',
      });
    }
  });

  // Report whether server-side DHIS2 env variables are configured (never returns secrets)
  app.get('/api/dhis2/env-config', (_req: Request, res: Response) => {
    const baseUrl = (process.env.DHIS2_BASE_URL || '').trim().replace(/\/+$/, '');
    const hasToken = Boolean((process.env.DHIS2_API_TOKEN || '').trim());
    const hasBasic = Boolean(
      (process.env.DHIS2_USERNAME || '').trim() && (process.env.DHIS2_PASSWORD || '').trim()
    );
    res.json({
      configured: Boolean(baseUrl),
      baseUrl,
      authMode: hasToken ? 'pat' : hasBasic ? 'basic' : 'none',
    });
  });

  // Live DHIS2 Instance API Proxy (solves CORS when testing against live DHIS2 servers)
  app.post('/api/dhis2/proxy', async (req: Request, res: Response) => {
    const rawBaseUrl = typeof req.body?.baseUrl === 'string' ? req.body.baseUrl.trim() : '';
    const authType = typeof req.body?.authType === 'string' ? req.body.authType : 'none';
    const rawUsername = typeof req.body?.username === 'string' ? req.body.username : '';
    const rawPassword = typeof req.body?.password === 'string' ? req.body.password : '';
    const rawToken = typeof req.body?.apiToken === 'string' ? req.body.apiToken.trim() : '';

    let endpoint: string;
    try {
      endpoint = sanitizeDhis2Endpoint(req.body?.endpoint);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid DHIS2 endpoint.' });
      return;
    }

    const envBaseUrl = (process.env.DHIS2_BASE_URL || '').trim().replace(/\/+$/, '');
    const effectiveBaseStr = (rawBaseUrl || (authType === 'env' ? envBaseUrl : '')).replace(/\/+$/, '');
    if (!effectiveBaseStr) {
      res.status(400).json({ error: 'Please provide a live DHIS2 instance base URL.' });
      return;
    }

    let targetUrl: URL;
    try {
      const baseParsed = validateExternalUrl(effectiveBaseStr);
      // Combine instance base path (e.g., /stable-2-41-3) + /api/...
      const basePath = baseParsed.pathname.replace(/\/+$/, '');
      const fullPath = `${basePath}${endpoint}`;
      targetUrl = new URL(`${baseParsed.origin}${fullPath}`);
      if (targetUrl.origin !== baseParsed.origin) {
        throw new Error('Invalid DHIS2 endpoint path.');
      }
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid DHIS2 instance URL.' });
      return;
    }

    const headers: Record<string, string> = {
      Accept: 'application/json, text/csv, text/plain, */*',
      'User-Agent': 'PivotSheet-DHIS2-AppShell/1.0',
    };

    if (authType === 'env') {
      // Only attach server-side credentials when targeting the exact configured DHIS2_BASE_URL
      if (urlMatchesEnvBase(targetUrl, envBaseUrl)) {
        const envToken = (process.env.DHIS2_API_TOKEN || '').trim();
        const envUser = (process.env.DHIS2_USERNAME || '').trim();
        const envPass = (process.env.DHIS2_PASSWORD || '').trim();
        if (envToken) {
          headers.Authorization = `ApiToken ${envToken}`;
        } else if (envUser && envPass) {
          headers.Authorization = `Basic ${Buffer.from(`${envUser}:${envPass}`).toString('base64')}`;
        }
      }
    } else if (authType === 'pat' && rawToken) {
      headers.Authorization = `ApiToken ${rawToken}`;
    } else if (authType === 'basic' && rawUsername) {
      headers.Authorization = `Basic ${Buffer.from(`${rawUsername}:${rawPassword}`).toString('base64')}`;
    }

    try {
      const { response: upstream, finalUrl } = await safeFetchWithRedirectValidation(
        targetUrl,
        headers
      );

      const contentType = upstream.headers.get('content-type') || '';
      const arrayBuffer = await upstream.arrayBuffer();
      if (arrayBuffer.byteLength > MAX_BYTES) {
        res.status(413).json({ error: 'DHIS2 response exceeded the 15 MB size limit.' });
        return;
      }

      const rawText = Buffer.from(arrayBuffer).toString('utf8');

      // Detect DHIS2 HTML login page redirect (happens when session/credentials are invalid)
      if (
        contentType.toLowerCase().includes('text/html') &&
        (rawText.includes('dhis-web-commons-security') || rawText.includes('j_spring_security_check'))
      ) {
        res.status(401).json({
          error: 'DHIS2 authentication required. Please check your username, password, or Personal Access Token.',
          status: 401,
        });
        return;
      }

      if (!upstream.ok) {
        let detail = `DHIS2 server returned HTTP ${upstream.status} (${upstream.statusText || 'Error'}).`;
        try {
          const parsedErr = JSON.parse(rawText);
          if (parsedErr?.message) {
            detail = `DHIS2 HTTP ${upstream.status}: ${parsedErr.message}`;
          }
        } catch {
          // keep default message
        }
        res.status(upstream.status === 401 || upstream.status === 403 || upstream.status === 404 ? upstream.status : 502).json({
          error: detail,
          status: upstream.status,
        });
        return;
      }

      let parsedJson: unknown = null;
      if (contentType.toLowerCase().includes('json') || rawText.trimStart().startsWith('{') || rawText.trimStart().startsWith('[')) {
        try {
          parsedJson = JSON.parse(rawText);
        } catch {
          parsedJson = null;
        }
      }

      res.json({
        ok: true,
        status: upstream.status,
        contentType,
        resolvedUrl: finalUrl,
        data: parsedJson,
        text: parsedJson === null ? rawText : undefined,
      });
    } catch (err: unknown) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      res.status(isAbort ? 504 : 502).json({
        error: isAbort
          ? 'DHIS2 request timed out after 25 seconds.'
          : `Unable to reach DHIS2 instance: ${err instanceof Error ? err.message : 'Network error'}`,
      });
    }
  });

  // Sample dataset endpoints (DHIS2 Event Analytics JSON, Retail JSON, CSV, and multi-sheet XLSX)
  app.get('/api/samples/:slug', (req: Request, res: Response) => {
    const slug = req.params.slug;
    if (slug === 'dhis2-malaria-events.json') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.send(JSON.stringify(buildDhis2EventAnalyticsSample()));
      return;
    }
    if (slug === 'global-retail-orders.json') {
      const payload = {
        dataset: 'Global Retail Orders 2026',
        currency: 'USD',
        orders: buildRetailOrdersSample(),
      };
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.send(JSON.stringify(payload));
      return;
    }
    if (slug === 'saas-subscription-metrics.csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.send(buildSaasMetricsCsv());
      return;
    }
    if (slug === 'supply-chain-ledger.xlsx') {
      const buf = buildSupplyChainXlsxBuffer();
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader('Content-Disposition', 'inline; filename="supply-chain-ledger.xlsx"');
      res.send(buf);
      return;
    }
    res.status(404).json({ error: 'Sample dataset not found' });
  });

  // Generic URL CORS Proxy (supports JSON, CSV, XLSX, and direct DHIS2 Analytics URLs with optional auth)
  app.post('/api/fetch-url', async (req: Request, res: Response) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const authType = typeof req.body?.authType === 'string' ? req.body.authType : 'none';
    const rawUsername = typeof req.body?.username === 'string' ? req.body.username : '';
    const rawPassword = typeof req.body?.password === 'string' ? req.body.password : '';
    const rawToken = typeof req.body?.apiToken === 'string' ? req.body.apiToken.trim() : '';

    if (!rawUrl) {
      res.status(400).json({ error: 'Please provide a valid URL.' });
      return;
    }

    if (rawUrl.startsWith('/api/samples/')) {
      const slug = rawUrl.replace('/api/samples/', '').split('?')[0];
      if (slug === 'dhis2-malaria-events.json') {
        res.json({
          ok: true,
          contentType: 'application/json',
          formatHint: 'json',
          fileName: slug,
          isBinary: false,
          text: JSON.stringify(buildDhis2EventAnalyticsSample()),
        });
        return;
      }
      if (slug === 'global-retail-orders.json') {
        const text = JSON.stringify({
          dataset: 'Global Retail Orders 2026',
          currency: 'USD',
          orders: buildRetailOrdersSample(),
        });
        res.json({
          ok: true,
          contentType: 'application/json',
          formatHint: 'json',
          fileName: slug,
          isBinary: false,
          text,
        });
        return;
      }
      if (slug === 'saas-subscription-metrics.csv') {
        res.json({
          ok: true,
          contentType: 'text/csv',
          formatHint: 'csv',
          fileName: slug,
          isBinary: false,
          text: buildSaasMetricsCsv(),
        });
        return;
      }
      if (slug === 'supply-chain-ledger.xlsx') {
        const buf = buildSupplyChainXlsxBuffer();
        res.json({
          ok: true,
          contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          formatHint: 'xlsx',
          fileName: slug,
          isBinary: true,
          dataBase64: buf.toString('base64'),
        });
        return;
      }
      res.status(404).json({ error: 'Sample dataset not found.' });
      return;
    }

    let parsedUrl: URL;
    try {
      parsedUrl = validateExternalUrl(rawUrl);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid URL.' });
      return;
    }

    const headers: Record<string, string> = {
      Accept:
        'application/json, text/csv, text/plain, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/vnd.ms-excel, */*',
      'User-Agent': 'PivotSheet-DHIS2-Fetcher/1.0',
    };

    if (authType === 'pat' && rawToken) {
      headers.Authorization = `ApiToken ${rawToken}`;
    } else if (authType === 'basic' && rawUsername) {
      headers.Authorization = `Basic ${Buffer.from(`${rawUsername}:${rawPassword}`).toString('base64')}`;
    } else if (authType === 'env') {
      const envBaseUrl = (process.env.DHIS2_BASE_URL || '').trim().replace(/\/+$/, '');
      if (urlMatchesEnvBase(parsedUrl, envBaseUrl)) {
        const envToken = (process.env.DHIS2_API_TOKEN || '').trim();
        const envUser = (process.env.DHIS2_USERNAME || '').trim();
        const envPass = (process.env.DHIS2_PASSWORD || '').trim();
        if (envToken) headers.Authorization = `ApiToken ${envToken}`;
        else if (envUser && envPass) {
          headers.Authorization = `Basic ${Buffer.from(`${envUser}:${envPass}`).toString('base64')}`;
        }
      }
    }

    try {
      const { response: upstream } = await safeFetchWithRedirectValidation(
        parsedUrl,
        headers
      );

      if (!upstream.ok) {
        res.status(upstream.status === 401 || upstream.status === 403 ? upstream.status : 502).json({
          error: `Remote server returned HTTP ${upstream.status} (${upstream.statusText || 'Error'}).`,
        });
        return;
      }

      const contentLengthHeader = upstream.headers.get('content-length');
      if (contentLengthHeader && Number(contentLengthHeader) > MAX_BYTES) {
        res.status(413).json({ error: 'Remote dataset exceeds the 15 MB size limit.' });
        return;
      }

      const arrayBuffer = await upstream.arrayBuffer();
      if (arrayBuffer.byteLength > MAX_BYTES) {
        res.status(413).json({ error: 'Remote dataset exceeds the 15 MB size limit.' });
        return;
      }

      const buffer = Buffer.from(arrayBuffer);
      const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
      const formatHint = detectFormatHint(parsedUrl.toString(), contentType, buffer);
      const pathParts = parsedUrl.pathname.split('/').filter(Boolean);
      const fileName = pathParts[pathParts.length - 1] || parsedUrl.hostname;

      if (formatHint === 'xlsx') {
        res.json({
          ok: true,
          contentType,
          formatHint,
          fileName,
          isBinary: true,
          dataBase64: buffer.toString('base64'),
        });
        return;
      }

      res.json({
        ok: true,
        contentType,
        formatHint,
        fileName,
        isBinary: false,
        text: buffer.toString('utf8'),
      });
    } catch (err: unknown) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      res.status(isAbort ? 504 : 502).json({
        error: isAbort
          ? 'Request timed out after 25 seconds while fetching the URL.'
          : `Unable to fetch URL: ${err instanceof Error ? err.message : 'Network error'}`,
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`PivotSheet DHIS2 App Shell server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
