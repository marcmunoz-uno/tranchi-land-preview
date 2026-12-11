/**
 * Luxury land search (variant 3): the view model behind the PropStream-style
 * workspace. Pure functions only, so the filter, share-URL and CSV rules can be
 * tested and later moved into production Browse Deals unchanged.
 *
 * Builder economics (max land price, new-build comps, land share) are optional
 * fields: the current cache does not carry them, and the UI shows them as
 * pending instead of estimating.
 */
import type { LandRecord } from '../types';
import { addressLabel, landSellerSignal, median } from '../lib/analysis';
import { marketId } from '../lib/markets';

export type ZoningClass = 'single_family' | 'two_family' | 'multifamily' | 'commercial' | 'industrial' | 'agricultural' | 'other' | 'unknown';

export const ZONING_CLASS_LABEL: Record<ZoningClass, string> = {
  single_family: 'Single-family',
  two_family: '1–2 family',
  multifamily: 'Multifamily',
  commercial: 'Commercial',
  industrial: 'Industrial',
  agricultural: 'Agricultural',
  other: 'Other',
  unknown: 'Not on record',
};

/** Pin and badge colour per zoning class (residential = the classes a luxury builder wants). */
export const ZONING_CLASS_COLOR: Record<ZoningClass, string> = {
  single_family: '#C9A84C',
  two_family: '#E3C66F',
  multifamily: '#5B8DEF',
  commercial: '#A77BDB',
  industrial: '#8A94A6',
  agricultural: '#4FA36B',
  other: '#6F7C91',
  unknown: '#3D4A60',
};

/** Classes a luxury single-family builder can usually build on by right. */
export const BUILDABLE_CLASSES: ReadonlySet<ZoningClass> = new Set(['single_family', 'two_family']);

/**
 * Map a local zoning code to a broad class. Codes differ by municipality, so
 * this is a first pass from common prefixes; a code it does not recognise is
 * "other", never guessed into a residential class.
 */
export function zoningClass(code: string | null | undefined): ZoningClass {
  if (!code) return 'unknown';
  const raw = code.trim().toUpperCase();
  if (!raw) return 'unknown';
  // Some feeds prefix the municipality (WP-R-1A = Winter Park R-1A): classify the district part.
  const c = /^[A-Z]{2,4}-(R|RS|RE|SF|MF|RM|C|B|I|M|A|AG|O|MU)\b/.test(raw) ? raw.replace(/^[A-Z]{2,4}-/, '') : raw;
  if (/^(2F|R-?2|RD|TF|DUP)/.test(c)) return 'two_family';
  if (/^(1F|RS|RE|RSF|SF|R-?1|R1|RR|ER|E-?\d)/.test(c)) return 'single_family';
  if (/^(MF|RM|R-?[3-9]|MR|MH|TH|PUD)/.test(c)) return 'multifamily';
  if (/^(GI|SI|LI|HI|I-?\d|M-?\d|IND)/.test(c)) return 'industrial';
  if (/^(LR|GR|B-?\d|C-?\d|CB|CG|CN|NC|GC|OF|O-?\d|MU)/.test(c)) return 'commercial';
  if (/^(A-?\d|AG|AR|RU)/.test(c)) return 'agricultural';
  return 'other';
}

/** Builder underwriting carried by a production luxury_wholesale deal (distressMeta.luxury_wholesale). */
export type LuxDeal = {
  active: boolean;
  tranchiUrl: string;
  sourceUrl: string | null;
  photo: string | null;
  estimatedValue: number | null;
  estimatedValueBasis: string | null;
  builderMaxLandPrice: number | null;
  builderMaxRange: [number | null, number | null];
  maxContractPrice: number | null;
  assignmentFeeRange: [number | null, number | null];
  exitValue: number | null;
  medianNewBuildPrice: number | null;
  medianNewBuildPsf: number | null;
  newBuildComps: number | null;
  targetSqft: number | null;
  landShare: number | null;
  comps: { address: string; distance_mi: number | null; price: number | null; psf: number | null; sale_date: string | null }[];
  teardownSignals: string[];
  risks: string[];
  mustVerify: string[];
  zoningNote: string | null;
  wholesaleRule: string | null;
  equity: number | null;
  asOf: string | null;
};
export type LuxRecord = LandRecord & { deal?: LuxDeal };

export type ParcelKind = 'all' | 'vacant' | 'teardown';
export type Category = 'buildable' | 'large' | 'level' | 'absentee' | 'trust' | 'pressure' | 'equity' | 'listed';

export const CATEGORIES: { id: Category; label: string; hint: string }[] = [
  { id: 'buildable', label: 'Buildable zoning', hint: 'Single-family or 1–2 family zoning' },
  { id: 'large', label: 'Large lots', hint: 'Half an acre or more' },
  { id: 'level', label: 'Level grade', hint: 'Topography recorded as level' },
  { id: 'absentee', label: 'Absentee', hint: 'Owner does not live there' },
  { id: 'trust', label: 'Trust / estate', hint: 'Trust-owned or inherited' },
  { id: 'pressure', label: 'Tax / legal', hint: 'Tax default, lien, foreclosure notice' },
  { id: 'equity', label: 'High equity', hint: 'High equity or free and clear' },
  { id: 'listed', label: 'Tried to sell', hint: 'Failed, expired or canceled listing' },
];

const PRESSURE_FLAGS = ['preforeclosure', 'noticeOfDefault', 'noticeOfLisPendens', 'noticeOfSale', 'activeAuction', 'taxDefault', 'involuntaryLien'];
const has = (r: LandRecord, flags: string[]) => flags.some(f => r.flags.includes(f));

export function inCategory(r: LandRecord, c: Category): boolean {
  switch (c) {
    case 'buildable': return BUILDABLE_CLASSES.has(zoningClass(r.lot.zoning));
    case 'large': return (r.lot.acres ?? 0) >= 0.5;
    case 'level': return /level/i.test(r.lot.topography ?? '');
    case 'absentee': return has(r, ['absenteeOwner', 'outOfStateOwner', 'absenteeOwnerOutOfState']);
    case 'trust': return has(r, ['trustOwned', 'inherited']);
    case 'pressure': return has(r, PRESSURE_FLAGS);
    case 'equity': return has(r, ['highEquity', 'freeAndClear']);
    case 'listed': return has(r, ['failedListing', 'expiredListing', 'canceledListing']);
  }
}

export type Sort = 'signal' | 'acresDesc' | 'acresAsc' | 'landValue' | 'recentSale';
export const SORT_LABEL: Record<Sort, string> = {
  signal: 'Seller signal',
  acresDesc: 'Largest lot',
  acresAsc: 'Smallest lot',
  landValue: 'Land value',
  recentSale: 'Most recent sale',
};

export type LuxFilters = {
  q: string;
  market: string; // 'all' or marketId
  kind: ParcelKind;
  classes: ZoningClass[]; // empty = any
  zoning: string; // exact code, 'all'
  topo: string; // exact topography, 'all'
  minAcres: string;
  maxAcres: string;
  minFrontage: string;
  maxLandValue: string;
  cats: Category[]; // AND
  armsLength: boolean;
  sort: Sort;
};

export const DEFAULT_LUX_FILTERS: LuxFilters = {
  q: '', market: 'all', kind: 'all', classes: [], zoning: 'all', topo: 'all',
  minAcres: '', maxAcres: '', minFrontage: '', maxLandValue: '', cats: [], armsLength: false, sort: 'signal',
};

const numOrNull = (v: string) => {
  if (v.trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

export function isVacant(r: LandRecord) {
  return r.validation.status === 'verified_vacant' || r.validation.status === 'probable_vacant';
}

/** Lng/lat ring; a point is kept when it falls inside (ray casting). */
export type Ring = [number, number][];
export function pointInRing(lng: number, lat: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Everything except the category tiles, so each tile can show its own count. */
export function passesBase(r: LandRecord, f: LuxFilters, area: Ring | null): boolean {
  const q = f.q.trim().toLowerCase();
  if (q) {
    const hay = `${addressLabel(r)} ${r.address.zip ?? ''} ${r.address.county ?? ''} ${r.apn ?? ''}`.toLowerCase();
    if (!q.split(/\s*,\s*|\s+/).filter(Boolean).every(t => hay.includes(t))) return false;
  }
  if (f.market !== 'all' && marketId(r) !== f.market) return false;
  if (f.kind === 'vacant' && !isVacant(r)) return false;
  if (f.kind === 'teardown' && r.validation.status !== 'improved') return false;
  if (f.classes.length && !f.classes.includes(zoningClass(r.lot.zoning))) return false;
  if (f.zoning !== 'all' && r.lot.zoning !== f.zoning) return false;
  if (f.topo !== 'all' && (r.lot.topography ?? 'unknown') !== f.topo) return false;
  const min = numOrNull(f.minAcres), max = numOrNull(f.maxAcres);
  if (min !== null && (r.lot.acres ?? -1) < min) return false;
  if (max !== null && (r.lot.acres == null || r.lot.acres > max)) return false;
  const fr = numOrNull(f.minFrontage);
  if (fr !== null && (r.lot.frontageFeet ?? -1) < fr) return false;
  const lv = numOrNull(f.maxLandValue);
  if (lv !== null && (r.assessment.landMarketValue == null || r.assessment.landMarketValue > lv)) return false;
  if (f.armsLength && r.sale.transactionTypeCode !== 'B') return false;
  if (area) {
    if (r.address.lat == null || r.address.lng == null || !pointInRing(r.address.lng, r.address.lat, area)) return false;
  }
  return true;
}

export function filterParcels<T extends LandRecord>(records: T[], f: LuxFilters, area: Ring | null): T[] {
  return records
    .filter(r => passesBase(r, f, area) && f.cats.every(c => inCategory(r, c)))
    .sort((a, b) => {
      if (f.sort === 'acresDesc') return (b.lot.acres ?? -1) - (a.lot.acres ?? -1);
      if (f.sort === 'acresAsc') return (a.lot.acres ?? Infinity) - (b.lot.acres ?? Infinity);
      if (f.sort === 'landValue') return (b.assessment.landMarketValue ?? -1) - (a.assessment.landMarketValue ?? -1);
      if (f.sort === 'recentSale') return (b.sale.date ?? '').localeCompare(a.sale.date ?? '');
      return landSellerSignal(b).score - landSellerSignal(a).score || addressLabel(a).localeCompare(addressLabel(b));
    });
}

/** Count per category tile, given every other filter (PropStream's tile counts). */
export function categoryCounts(records: LandRecord[], f: LuxFilters, area: Ring | null): Record<Category, number> {
  const base = records.filter(r => passesBase(r, f, area));
  const out = Object.fromEntries(CATEGORIES.map(c => [c.id, 0])) as Record<Category, number>;
  for (const c of CATEGORIES) {
    const others = f.cats.filter(x => x !== c.id);
    out[c.id] = base.filter(r => others.every(o => inCategory(r, o)) && inCategory(r, c.id)).length;
  }
  return out;
}

export type AreaInsights = {
  count: number;
  medianAcres: number | null;
  medianLandValue: number | null;
  medianLandPerAcre: number | null;
  buildableShare: number | null;
  levelShare: number | null;
  topZoning: string | null;
};

export function areaInsights(rows: LandRecord[]): AreaInsights {
  const acres = rows.map(r => r.lot.acres).filter((v): v is number => v != null && v > 0);
  const lv = rows.map(r => r.assessment.landMarketValue).filter((v): v is number => v != null && v > 0);
  const lpa = rows.filter(r => r.lot.acres && r.assessment.landMarketValue).map(r => r.assessment.landMarketValue! / r.lot.acres!);
  const withTopo = rows.filter(r => r.lot.topography);
  const counts = new Map<string, number>();
  rows.forEach(r => r.lot.zoning && counts.set(r.lot.zoning, (counts.get(r.lot.zoning) ?? 0) + 1));
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  return {
    count: rows.length,
    medianAcres: median(acres),
    medianLandValue: median(lv),
    medianLandPerAcre: median(lpa),
    buildableShare: rows.length ? rows.filter(r => BUILDABLE_CLASSES.has(zoningClass(r.lot.zoning))).length / rows.length : null,
    levelShare: withTopo.length ? withTopo.filter(r => /level/i.test(r.lot.topography!)).length / withTopo.length : null,
    topZoning: top ? top[0] : null,
  };
}

// ── Share URL ────────────────────────────────────────────────────────────────

const LIST_SEP = '.';
export type ShareState = { filters: LuxFilters; shortlist: string[]; selected: string | null; shortlistOnly: boolean; area: Ring | null };

export function encodeShare(base: string, s: ShareState): string {
  const url = new URL(base);
  url.search = '';
  const f = s.filters, d = DEFAULT_LUX_FILTERS;
  const set = (k: string, v: string, def: string) => { if (v !== def) url.searchParams.set(k, v); };
  set('q', f.q, d.q); set('m', f.market, d.market); set('k', f.kind, d.kind);
  set('zc', f.classes.join(LIST_SEP), ''); set('z', f.zoning, d.zoning); set('t', f.topo, d.topo);
  set('amin', f.minAcres, ''); set('amax', f.maxAcres, ''); set('fr', f.minFrontage, ''); set('lv', f.maxLandValue, '');
  set('c', f.cats.join(LIST_SEP), ''); set('al', f.armsLength ? '1' : '', ''); set('s', f.sort, d.sort);
  set('sl', s.shortlist.join(LIST_SEP), ''); set('p', s.selected ?? '', ''); set('so', s.shortlistOnly ? '1' : '', '');
  if (s.area) url.searchParams.set('a', s.area.map(([x, y]) => `${x.toFixed(5)},${y.toFixed(5)}`).join(';'));
  return url.toString();
}

const ZC = new Set(Object.keys(ZONING_CLASS_LABEL));
const CATS = new Set(CATEGORIES.map(c => c.id as string));
const SORTS = new Set(Object.keys(SORT_LABEL));
const numText = (v: string | null) => (v && numOrNull(v) !== null ? v : '');

/** Read a shared link back; anything unknown falls back to the default rather than erroring. */
export function decodeShare(search: string, validIds: ReadonlySet<string>): ShareState {
  const p = new URLSearchParams(search);
  const list = (k: string) => (p.get(k) ?? '').split(LIST_SEP).filter(Boolean);
  const kind = p.get('k');
  const area = (p.get('a') ?? '').split(';').map(pt => pt.split(',').map(Number) as [number, number])
    .filter(pt => pt.length === 2 && pt.every(Number.isFinite));
  const selected = p.get('p');
  return {
    filters: {
      q: (p.get('q') ?? '').slice(0, 120),
      market: p.get('m') ?? 'all',
      kind: kind === 'vacant' || kind === 'teardown' ? kind : 'all',
      classes: list('zc').filter(c => ZC.has(c)) as ZoningClass[],
      zoning: p.get('z') ?? 'all',
      topo: p.get('t') ?? 'all',
      minAcres: numText(p.get('amin')), maxAcres: numText(p.get('amax')),
      minFrontage: numText(p.get('fr')), maxLandValue: numText(p.get('lv')),
      cats: list('c').filter(c => CATS.has(c)) as Category[],
      armsLength: p.get('al') === '1',
      sort: SORTS.has(p.get('s') ?? '') ? (p.get('s') as Sort) : 'signal',
    },
    shortlist: [...new Set(list('sl').filter(id => validIds.has(id)))],
    selected: selected && validIds.has(selected) ? selected : null,
    shortlistOnly: p.get('so') === '1',
    area: area.length >= 3 ? area : null,
  };
}

// ── CSV ─────────────────────────────────────────────────────────────────────

const CSV_COLUMNS: [string, (r: LandRecord) => string | number | null][] = [
  ['tranchi_id', r => r.id], ['apn', r => r.apn], ['street', r => r.address.street], ['city', r => r.address.city],
  ['state', r => r.address.state], ['zip', r => r.address.zip], ['county', r => r.address.county],
  ['lat', r => r.address.lat], ['lng', r => r.address.lng],
  ['zoning', r => r.lot.zoning], ['zoning_class', r => ZONING_CLASS_LABEL[zoningClass(r.lot.zoning)]],
  ['topography', r => r.lot.topography], ['lot_acres', r => r.lot.acres], ['lot_sqft', r => r.lot.squareFeet],
  ['frontage_ft', r => r.lot.frontageFeet], ['depth_ft', r => r.lot.depthFeet], ['land_use', r => r.propertyTypeDetail],
  ['parcel_status', r => r.validation.status], ['building_sqft', r => r.building.livingArea], ['year_built', r => r.building.yearBuilt],
  ['land_market_value', r => r.assessment.landMarketValue], ['total_market_value', r => r.assessment.totalMarketValue],
  ['last_sale_price', r => r.sale.price], ['last_sale_date', r => r.sale.date], ['last_sale_type', r => r.sale.transactionType],
  ['seller_signals', r => landSellerSignal(r).reasons.join('; ')], ['cached_at', r => r.cachedAt],
  ['estimated_value', r => (r as LuxRecord).deal?.estimatedValue ?? null],
  ['builder_max_land_price', r => (r as LuxRecord).deal?.builderMaxLandPrice ?? null],
  ['max_contract_price', r => (r as LuxRecord).deal?.maxContractPrice ?? null],
  ['assignment_fee_low', r => (r as LuxRecord).deal?.assignmentFeeRange[0] ?? null],
  ['assignment_fee_high', r => (r as LuxRecord).deal?.assignmentFeeRange[1] ?? null],
  ['median_new_build_price', r => (r as LuxRecord).deal?.medianNewBuildPrice ?? null],
  ['median_new_build_psf', r => (r as LuxRecord).deal?.medianNewBuildPsf ?? null],
  ['tranchi_url', r => (r as LuxRecord).deal?.tranchiUrl ?? null],
];

function csvCell(v: string | number | null): string {
  if (v == null) return '';
  let s = String(v);
  // Neutralise spreadsheet formulas.
  if (/^[=+\-@\t\r]/.test(s) && typeof v === 'string') s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Parcel facts only: no owner names, mailing addresses or contact columns. */
export function toCsv(rows: LandRecord[]): string {
  return [CSV_COLUMNS.map(c => c[0]).join(','), ...rows.map(r => CSV_COLUMNS.map(([, get]) => csvCell(get(r))).join(','))].join('\r\n');
}

// ── Aerial thumbnail (Esri World Imagery tile around the point) ─────────────

export function aerialTileUrl(lat: number | null, lng: number | null, z = 18): string | null {
  if (lat == null || lng == null) return null;
  const n = 2 ** z;
  const x = Math.floor(((lng + 180) / 360) * n);
  const rad = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n);
  return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
}
