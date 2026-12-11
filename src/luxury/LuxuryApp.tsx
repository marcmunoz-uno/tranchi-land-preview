import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft, Bookmark, BookmarkCheck, ChevronDown, ChevronsLeft, ChevronsRight, Download, ExternalLink, FileDown, Filter, Link2,
  List, Map as MapIcon, Save, Search, Share2, SlidersHorizontal, Star, X,
} from 'lucide-react';
import type { LandRecord } from '../types';
import { dealRecords } from './deals';
import {
  acresLabel, addressLabel, dateLabel, landSellerSignal, money, number,
} from '../lib/analysis';
import { buildMarketSummaries } from '../lib/markets';
import { VACANCY_LABELS } from '../lib/vacancy';
import { CompOfferDialog } from '../components/CompOfferDialog';
import { LuxMap } from './LuxMap';

/** Where "Browse Deals" goes. Locally that is the Tranchi dev server's Luxury tab. */
const BROWSE_DEALS_URL = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_BROWSE_DEALS_URL ?? 'http://localhost:5850/properties/on-market?tab=luxury_wholesale';
import {
  aerialTileUrl, areaInsights, BUILDABLE_CLASSES, CATEGORIES, categoryCounts, decodeShare, DEFAULT_LUX_FILTERS, encodeShare,
  filterParcels, SORT_LABEL, toCsv, ZONING_CLASS_COLOR, ZONING_CLASS_LABEL, zoningClass,
  type Category, type LuxFilters, type LuxRecord, type ParcelKind, type Ring, type Sort, type ZoningClass,
} from './model';

const SHORTLIST_KEY = 'tranchi.luxury.shortlist.v1';
const SAVED_KEY = 'tranchi.luxury.savedSearches.v1';
const validIds = new Set(dealRecords.map(r => r.id));
const markets = buildMarketSummaries(dealRecords);
const zoningCodes = [...new Set(dealRecords.map(r => r.lot.zoning).filter((z): z is string => !!z))].sort();
const topographies = [...new Set(dealRecords.map(r => r.lot.topography ?? 'unknown'))].sort();
const CLASS_CHIPS: ZoningClass[] = ['single_family', 'two_family', 'multifamily', 'commercial', 'industrial', 'other', 'unknown'];

type Saved = { name: string; url: string };
const pct = (v: number | null) => (v == null ? '—' : `${Math.round(v * 100)}%`);
const short = (v: number | null) => (v == null ? '—' : v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `$${Math.round(v / 1e3)}k` : `$${Math.round(v)}`);

function readJson<T>(key: string, fallback: T): T {
  try { const v = localStorage.getItem(key); return v ? (JSON.parse(v) as T) : fallback; } catch { return fallback; }
}

export default function LuxuryApp() {
  const initial = useMemo(() => decodeShare(window.location.search, validIds), []);
  const hasShared = window.location.search.length > 1;
  const [filters, setFilters] = useState<LuxFilters>(initial.filters);
  const [draftQ, setDraftQ] = useState(initial.filters.q);
  const [area, setArea] = useState<Ring | null>(initial.area);
  const [shortlist, setShortlist] = useState<string[]>(() =>
    hasShared && initial.shortlist.length ? initial.shortlist : readJson<string[]>(SHORTLIST_KEY, []).filter(id => validIds.has(id)));
  const [shortlistOnly, setShortlistOnly] = useState(initial.shortlistOnly);
  const [selectedId, setSelectedId] = useState<string | null>(initial.selected);
  const [focusKey, setFocusKey] = useState(0);
  const [railOpen, setRailOpen] = useState(() => window.innerWidth > 900);
  const [resOpen, setResOpen] = useState(true); // right results/deal panel (desktop)
  const [listOpen, setListOpen] = useState(false); // mobile sheet
  const [saved, setSaved] = useState<Saved[]>(() => readJson<Saved[]>(SAVED_KEY, []));
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [offerFor, setOfferFor] = useState<LandRecord | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const shortSet = useMemo(() => new Set(shortlist), [shortlist]);
  const matched = useMemo(() => filterParcels(dealRecords, filters, area), [filters, area]);
  const shown = useMemo(() => (shortlistOnly ? matched.filter(r => shortSet.has(r.id)) : matched), [matched, shortlistOnly, shortSet]);
  const counts = useMemo(() => categoryCounts(dealRecords, filters, area), [filters, area]);
  const insights = useMemo(() => areaInsights(shown), [shown]);
  const selected = selectedId ? dealRecords.find(r => r.id === selectedId) ?? null : null;

  useEffect(() => { try { localStorage.setItem(SHORTLIST_KEY, JSON.stringify(shortlist)); } catch { /* private mode */ } }, [shortlist]);
  useEffect(() => { try { localStorage.setItem(SAVED_KEY, JSON.stringify(saved)); } catch { /* private mode */ } }, [saved]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 2600); return () => clearTimeout(t); }, [toast]);

  const shareUrl = useCallback(() => encodeShare(window.location.href, { filters, shortlist, selected: selectedId, shortlistOnly, area }), [filters, shortlist, selectedId, shortlistOnly, area]);
  // Keep the address bar in step, so a refresh or a copied URL reproduces the view.
  useEffect(() => { window.history.replaceState(null, '', shareUrl()); }, [shareUrl]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || offerFor) return;
      if (saveOpen) setSaveOpen(false); else if (selectedId) setSelectedId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [saveOpen, selectedId, offerFor]);

  const set = <K extends keyof LuxFilters>(k: K, v: LuxFilters[K]) => setFilters(f => ({ ...f, [k]: v }));
  const toggleIn = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter(x => x !== v) : [...list, v]);
  const toggleShort = (id: string) => setShortlist(s => (s.includes(id) ? s.filter(x => x !== id) : [...s, id]));
  const pick = (id: string, fromList: boolean) => { setSelectedId(id); if (fromList) setFocusKey(k => k + 1); setListOpen(true); setResOpen(true); };
  const clearAll = () => { setFilters(DEFAULT_LUX_FILTERS); setDraftQ(''); setArea(null); setShortlistOnly(false); setSelectedId(null); };

  const copy = async (text: string, msg: string) => {
    try { await navigator.clipboard.writeText(text); setToast(msg); } catch { window.prompt('Copy this link', text); }
  };
  const exportCsv = () => {
    const rows = shown;
    if (!rows.length) { setToast('Nothing to export: no deals match'); return; }
    const blob = new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `tranchi-luxury-deals-${shortlistOnly ? 'shortlist-' : ''}${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
    setToast(`Exported ${rows.length} deal${rows.length === 1 ? '' : 's'} to CSV`);
  };
  const saveSearch = () => {
    const name = saveName.trim().slice(0, 60);
    if (!name) return;
    setSaved(s => [...s.filter(x => x.name.toLowerCase() !== name.toLowerCase()), { name, url: shareUrl() }].sort((a, b) => a.name.localeCompare(b.name)));
    setSaveName(''); setSaveOpen(false); setToast(`Saved “${name}” on this device`);
  };
  const openSaved = (s: Saved) => {
    const st = decodeShare(new URL(s.url).search, validIds);
    setFilters(st.filters); setDraftQ(st.filters.q); setArea(st.area); setShortlistOnly(st.shortlistOnly); setSelectedId(st.selected); setSaveOpen(false);
  };

  const activeCount = useMemo(() => {
    const d = DEFAULT_LUX_FILTERS;
    return (['market', 'kind', 'zoning', 'topo', 'minAcres', 'maxAcres', 'minFrontage', 'maxLandValue'] as const).filter(k => filters[k] !== d[k]).length
      + (filters.classes.length ? 1 : 0) + (filters.armsLength ? 1 : 0) + (area ? 1 : 0);
  }, [filters, area]);

  return (
    <div className={`lx ${railOpen ? 'rail-open' : 'rail-closed'} ${resOpen ? 'res-open' : 'res-closed'} ${listOpen ? 'list-open' : ''}`}>
      {/* ── Top bar: PropStream-style search + actions ───────────────── */}
      <header className="lx-top">
        <a className="lx-backlink" href={BROWSE_DEALS_URL} title="Back to Browse Deals"><ArrowLeft size={16} /><span className="lx-lbl">Browse Deals</span></a>
        <div className="lx-brand">
          <img className="lx-logo" src="/tranchi-logo.png" alt="" aria-hidden />
          <div><b>TRANCHI</b><small>Luxury land</small></div>
        </div>
        <form className="lx-search" role="search" onSubmit={e => { e.preventDefault(); set('q', draftQ); }}>
          <Search size={16} aria-hidden />
          <input value={draftQ} onChange={e => setDraftQ(e.target.value)} placeholder="State, county, city, ZIP or APN" aria-label="Search parcels" />
          {draftQ && <button type="button" className="lx-x" onClick={() => { setDraftQ(''); set('q', ''); }} aria-label="Clear search"><X size={15} /></button>}
          <button type="submit" className="lx-search-go">Search</button>
        </form>
        <div className="lx-seg" role="group" aria-label="Parcel type">
          {([['all', 'All'], ['vacant', 'Vacant land'], ['teardown', 'Teardowns']] as [ParcelKind, string][]).map(([k, l]) => (
            <button key={k} className={filters.kind === k ? 'on' : ''} onClick={() => set('kind', k)}>{l}</button>
          ))}
        </div>
        <button className={`lx-btn ${railOpen ? 'lx-btn-on' : ''}`} onClick={() => setRailOpen(o => !o)}>
          <SlidersHorizontal size={15} /> Filters{activeCount ? <em>{activeCount}</em> : null}
        </button>
        <div className="lx-pop-wrap">
          <button className="lx-btn lx-btn-gold" onClick={() => setSaveOpen(o => !o)} aria-expanded={saveOpen}><Save size={15} /><span className="lx-lbl"> Save</span> <ChevronDown size={14} /></button>
          {saveOpen && (
            <div className="lx-pop" role="dialog" aria-label="Saved searches">
              <form onSubmit={e => { e.preventDefault(); saveSearch(); }}>
                <input autoFocus value={saveName} onChange={e => setSaveName(e.target.value)} placeholder="Name this search" maxLength={60} />
                <button className="lx-btn lx-btn-gold" disabled={!saveName.trim()}>Save</button>
              </form>
              {saved.length ? saved.map(s => (
                <div key={s.name} className="lx-saved">
                  <button onClick={() => openSaved(s)}>{s.name}</button>
                  <button className="lx-icon" onClick={() => setSaved(v => v.filter(x => x.name !== s.name))} aria-label={`Delete ${s.name}`}><X size={13} /></button>
                </div>
              )) : <p className="lx-muted">Saved searches stay on this device.</p>}
            </div>
          )}
        </div>
        <button className="lx-btn lx-ghost" onClick={clearAll}>Clear all</button>
        <div className="lx-top-actions">
          <button className={`lx-btn ${shortlistOnly ? 'lx-btn-on' : ''}`} onClick={() => { setShortlistOnly(v => !v); setSelectedId(null); setListOpen(true); }} aria-pressed={shortlistOnly}>
            <Bookmark size={15} /> Shortlist <em>{shortlist.length}</em>
          </button>
          <button className="lx-btn" onClick={() => copy(shareUrl(), 'Search link copied')}><Share2 size={15} /> Share search</button>
          <button className="lx-btn" onClick={exportCsv}><Download size={15} /> Export CSV</button>
        </div>
      </header>

      {/* ── Category tiles with live counts ──────────────────────────── */}
      <nav className="lx-tiles" aria-label="Quick filters">
        {CATEGORIES.map(c => {
          const on = filters.cats.includes(c.id);
          return (
            <button key={c.id} className={`lx-tile ${on ? 'on' : ''}`} onClick={() => set('cats', toggleIn<Category>(filters.cats, c.id))} aria-pressed={on} title={c.hint}>
              <b>{counts[c.id].toLocaleString()}</b><span>{c.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="lx-body">
        {/* ── Left rail: stats + filters ─────────────────────────────── */}
        <aside className="lx-rail" aria-label="Filters">
          <div className="lx-rail-head">
            <span>Search the dataset</span>
            <button className="lx-icon" onClick={() => setRailOpen(false)} aria-label="Collapse filters"><ChevronsLeft size={16} /></button>
          </div>
          <div className="lx-stats">
            <div><b>{matched.length.toLocaleString()}</b><span>Matched</span></div>
            <div><b>{shown.filter(r => r.address.lat != null).length.toLocaleString()}</b><span>On map</span></div>
            <div><b>{insights.medianAcres == null ? '—' : `${number(insights.medianAcres)} ac`}</b><span>Median lot</span></div>
            <div><b>{short(insights.medianLandPerAcre)}</b><span>Land $ / acre</span></div>
          </div>
          <div className="lx-filters">
            <label className="lx-grp"><span>Market</span>
              <select value={filters.market} onChange={e => set('market', e.target.value)}>
                <option value="all">All {markets.length} markets</option>
                {markets.map(m => <option key={m.id} value={m.id}>{m.id} ({m.records})</option>)}
              </select>
            </label>
            <div className="lx-grp"><span>Zoning class</span>
              <div className="lx-chips">
                {CLASS_CHIPS.map(c => (
                  <button key={c} className={filters.classes.includes(c) ? 'on' : ''} onClick={() => set('classes', toggleIn(filters.classes, c))}>
                    <i style={{ background: ZONING_CLASS_COLOR[c] }} />{ZONING_CLASS_LABEL[c]}
                  </button>
                ))}
              </div>
            </div>
            <label className="lx-grp"><span>Zoning code</span>
              <select value={filters.zoning} onChange={e => set('zoning', e.target.value)}>
                <option value="all">All zoning codes</option>
                {zoningCodes.map(z => <option key={z} value={z}>{z} · {ZONING_CLASS_LABEL[zoningClass(z)]}</option>)}
              </select>
            </label>
            <div className="lx-grp"><span>Topography</span>
              <div className="lx-chips">
                <button className={filters.topo === 'all' ? 'on' : ''} onClick={() => set('topo', 'all')}>Any</button>
                {topographies.map(t => (
                  <button key={t} className={filters.topo === t ? 'on' : ''} onClick={() => set('topo', t)}>{t === 'unknown' ? 'Not on record' : t}</button>
                ))}
              </div>
            </div>
            <div className="lx-grp"><span>Lot size (acres)</span>
              <div className="lx-two">
                <input inputMode="decimal" placeholder="Min" value={filters.minAcres} onChange={e => set('minAcres', e.target.value)} aria-label="Minimum acres" />
                <input inputMode="decimal" placeholder="Max" value={filters.maxAcres} onChange={e => set('maxAcres', e.target.value)} aria-label="Maximum acres" />
              </div>
              <div className="lx-chips lx-chips-sm">
                {[['0.25', '¼ ac+'], ['0.5', '½ ac+'], ['1', '1 ac+'], ['2', '2 ac+']].map(([v, l]) => (
                  <button key={v} className={filters.minAcres === v && !filters.maxAcres ? 'on' : ''} onClick={() => setFilters(f => ({ ...f, minAcres: f.minAcres === v ? '' : v, maxAcres: '' }))}>{l}</button>
                ))}
              </div>
            </div>
            <div className="lx-grp"><span>Min frontage / max land value</span>
              <div className="lx-two">
                <input inputMode="numeric" placeholder="Frontage ft" value={filters.minFrontage} onChange={e => set('minFrontage', e.target.value)} aria-label="Minimum frontage in feet" />
                <input inputMode="numeric" placeholder="Land value $" value={filters.maxLandValue} onChange={e => set('maxLandValue', e.target.value)} aria-label="Maximum land value" />
              </div>
            </div>
            <label className="lx-check">
              <input type="checkbox" checked={filters.armsLength} onChange={e => set('armsLength', e.target.checked)} />
              Arm's-length last sale only
            </label>
            <button className="lx-btn lx-wide" onClick={clearAll}>Reset all filters</button>
            <p className="lx-note">Red pins are live Tranchi luxury-wholesale deals (teardown → builder), placed at the property address. Values are estimates, not asking prices; verify zoning with the municipality before contracting.</p>
          </div>
        </aside>

        {/* ── Map + insights ─────────────────────────────────────────── */}
        <main className="lx-center">
          <button className="lx-edge lx-edge-l" onClick={() => setRailOpen(o => !o)} aria-label={railOpen ? 'Hide filters panel' : 'Show filters panel'} title={railOpen ? 'Hide filters' : 'Show filters'}>
            {railOpen ? <ChevronsLeft size={15} /> : <><ChevronsRight size={15} /><Filter size={13} /></>}
          </button>
          <button className="lx-edge lx-edge-r" onClick={() => setResOpen(o => !o)} aria-label={resOpen ? 'Hide results panel' : 'Show results panel'} title={resOpen ? 'Hide results' : 'Show results'}>
            {resOpen ? <ChevronsRight size={15} /> : <><ChevronsLeft size={15} /><List size={13} /></>}
          </button>
          <LuxMap records={shown} shortlist={shortSet} selectedId={selectedId} focusKey={focusKey} onSelect={id => pick(id, false)} area={area} onArea={setArea} />
          <section className="lx-insights" aria-label="Area insights">
            <span className="lx-eyebrow">Area insights</span>
            <b>{area ? 'Drawn area' : filters.market === 'all' ? 'All markets' : filters.market}</b>
            <span><b>{insights.count.toLocaleString()}</b> deals</span>
            <span><b>{insights.medianAcres == null ? '—' : number(insights.medianAcres)}</b> median ac</span>
            <span><b>{short(insights.medianLandValue)}</b> median land value</span>
            <span><b className="lx-goldtext">{pct(insights.buildableShare)}</b> buildable zoning</span>
            <span><b>{pct(insights.levelShare)}</b> level grade</span>
            {insights.topZoning && <span>top zoning <b>{insights.topZoning}</b></span>}
          </section>
          <button className="lx-list-fab" onClick={() => setListOpen(o => !o)}>{listOpen ? <><MapIcon size={15} /> Map</> : <><List size={15} /> List · {shown.length}</>}</button>
        </main>

        {/* ── Results / parcel panel ─────────────────────────────────── */}
        <aside className="lx-results" aria-label="Results">
          {selected ? (
            <ParcelPanel
              r={selected}
              shortlisted={shortSet.has(selected.id)}
              onBack={() => setSelectedId(null)}
              onShort={() => toggleShort(selected.id)}
              onOffer={() => setOfferFor(selected)}
              onShare={() => copy(encodeShare(window.location.href, { filters, shortlist, selected: selected.id, shortlistOnly, area }), 'Parcel link copied')}
            />
          ) : (
            <>
              <div className="lx-res-head">
                <div>
                  <span className="lx-eyebrow">{shortlistOnly ? 'Shortlist' : 'Results'}</span>
                  <h2>{shown.length.toLocaleString()} deal{shown.length === 1 ? '' : 's'}{area ? ' in area' : ''}</h2>
                </div>
                <select value={filters.sort} onChange={e => set('sort', e.target.value as Sort)} aria-label="Sort parcels">
                  {Object.entries(SORT_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </div>
              <div className="lx-res-tabs lx-seg lx-seg-full">
                <button className={!shortlistOnly ? 'on' : ''} onClick={() => setShortlistOnly(false)}>All matches</button>
                <button className={shortlistOnly ? 'on' : ''} onClick={() => setShortlistOnly(true)}>Shortlist · {shortlist.length}</button>
              </div>
              <div className="lx-cards">
                {shown.length === 0 && (
                  <div className="lx-empty">
                    <b>{shortlistOnly ? 'Nothing shortlisted here' : 'No deals match'}</b>
                    <p>{shortlistOnly ? 'Star deals from the list or the map to build a shortlist.' : 'Widen the filters, clear a tile, or remove the drawn area.'}</p>
                    <button className="lx-btn lx-btn-gold" onClick={shortlistOnly ? () => setShortlistOnly(false) : clearAll}>{shortlistOnly ? 'Show all matches' : 'Clear all filters'}</button>
                  </div>
                )}
                {shown.slice(0, 150).map(r => <ParcelCard key={r.id} r={r} shortlisted={shortSet.has(r.id)} onOpen={() => pick(r.id, true)} onShort={() => toggleShort(r.id)} />)}
                {shown.length > 150 && <p className="lx-muted lx-more">Showing the first 150 of {shown.length}. Narrow the search or export the full list as CSV.</p>}
              </div>
            </>
          )}
        </aside>
      </div>

      {offerFor && <CompOfferDialog record={offerFor} onClose={() => setOfferFor(null)} onDownloaded={f => setToast(`PDF downloaded · ${f}`)} />}
      {toast && <div className="lx-toast" role="status">{toast}</div>}
    </div>
  );
}

function ZoneBadge({ r }: { r: LandRecord }) {
  const zc = zoningClass(r.lot.zoning);
  return (
    <span className="lx-zone" style={{ ['--zc' as string]: ZONING_CLASS_COLOR[zc] }}>
      <i />{r.lot.zoning ?? '—'} · {ZONING_CLASS_LABEL[zc]}
    </span>
  );
}

function Aerial({ r, z }: { r: LandRecord; z?: number }) {
  const [ok, setOk] = useState(true);
  const url = aerialTileUrl(r.address.lat, r.address.lng, z);
  return url && ok
    ? <img src={url} alt="" loading="lazy" onError={() => setOk(false)} />
    : <div className="lx-noimg">No aerial</div>;
}

/** The deal's own photo (S3 Street View capture); the aerial tile when there is none or it fails. */
function Photo({ r, z }: { r: LuxRecord; z?: number }) {
  const [ok, setOk] = useState(true);
  const src = r.deal?.photo;
  return src && ok ? <img src={src} alt="" loading="lazy" onError={() => setOk(false)} /> : <Aerial r={r} z={z} />;
}

const range = (lo: number | null, hi: number | null) => (hi == null ? '—' : lo == null || lo <= 0 ? `up to ${short(hi)}` : `${short(lo)} – ${short(hi)}`);

function ParcelCard({ r, shortlisted, onOpen, onShort }: { r: LuxRecord; shortlisted: boolean; onOpen: () => void; onShort: () => void }) {
  const sig = landSellerSignal(r);
  const d = r.deal;
  return (
    <article className="lx-card" onClick={onOpen} onKeyDown={e => { if (e.key === 'Enter') onOpen(); }} tabIndex={0} aria-label={`Open ${addressLabel(r)}`}>
      <div className="lx-card-img">
        <Photo r={r} />
        <ZoneBadge r={r} />
        <button className={`lx-star ${shortlisted ? 'on' : ''}`} onClick={e => { e.stopPropagation(); onShort(); }} aria-pressed={shortlisted} aria-label={shortlisted ? 'Remove from shortlist' : 'Add to shortlist'}>
          <Star size={15} fill={shortlisted ? 'currentColor' : 'none'} />
        </button>
        <span className={`lx-status ${d ? 'lx-status-deal' : ''}`}>{d ? 'Teardown → builder' : VACANCY_LABELS[r.validation.status]}</span>
      </div>
      <div className="lx-card-body">
        {d
          ? <div className="lx-card-price">{money(d.estimatedValue)}<small>est. value</small></div>
          : <div className="lx-card-price">{money(r.assessment.landMarketValue)}<small>land value</small></div>}
        <div className="lx-card-addr">{addressLabel(r)}{r.address.zip ? ` ${r.address.zip}` : ''}</div>
        {d && (
          <div className="lx-card-deal">
            <span>Builder max <b>{short(d.builderMaxLandPrice)}</b></span>
            <span>Fee <b>{range(d.assignmentFeeRange[0], d.assignmentFeeRange[1])}</b></span>
          </div>
        )}
        <div className="lx-card-facts">{acresLabel(r.lot.acres)} · {number(r.lot.squareFeet, 0)} sqft lot{r.building.livingArea ? ` · ${number(r.building.livingArea, 0)} sqft house` : ''}</div>
        <div className="lx-card-sig">
          {sig.reasons.slice(0, 3).map(x => <span key={x}>{x}</span>)}
        </div>
      </div>
    </article>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return <div className="lx-row"><span>{k}</span><b>{v}</b></div>;
}

function ParcelPanel({ r, shortlisted, onBack, onShort, onOffer, onShare }: {
  r: LuxRecord; shortlisted: boolean; onBack: () => void; onShort: () => void; onOffer: () => void; onShare: () => void;
}) {
  const zc = zoningClass(r.lot.zoning);
  const sig = landSellerSignal(r);
  const d = r.deal;
  const landShare = d?.landShare ?? (r.assessment.landMarketValue && r.assessment.totalMarketValue ? r.assessment.landMarketValue / r.assessment.totalMarketValue : null);
  const perAcre = r.assessment.landMarketValue && r.lot.acres ? r.assessment.landMarketValue / r.lot.acres : null;
  const { lat, lng } = r.address;
  const sv = lat != null && lng != null ? `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat},${lng}` : null;
  const gm = lat != null && lng != null ? `https://www.google.com/maps/search/?api=1&query=${lat},${lng}` : null;

  return (
    <div className="lx-panel">
      <div className="lx-panel-img">
        <Photo r={r} z={19} />
        <button className="lx-glass lx-back" onClick={onBack}><ArrowLeft size={15} /> Results</button>
        <button className={`lx-star ${shortlisted ? 'on' : ''}`} onClick={onShort} aria-pressed={shortlisted} aria-label={shortlisted ? 'Remove from shortlist' : 'Add to shortlist'}>
          <Star size={16} fill={shortlisted ? 'currentColor' : 'none'} />
        </button>
      </div>
      <div className="lx-panel-body">
        <span className="lx-eyebrow">{d ? 'Luxury wholesale · teardown → builder' : 'Parcel'} · APN {r.apn ?? '—'}</span>
        <h2>{r.address.street ?? r.apn ?? 'Property'}</h2>
        <p className="lx-muted">{[r.address.city, r.address.state, r.address.zip].filter(Boolean).join(', ')}</p>
        <div className="lx-badges">
          <ZoneBadge r={r} />
          <span className="lx-pill">{d ? 'Teardown' : VACANCY_LABELS[r.validation.status]}</span>
          {r.lot.topography && <span className="lx-pill">{r.lot.topography}</span>}
        </div>

        {d && (
          <div className="lx-dealhead">
            <div><span>Est. value</span><b>{short(d.estimatedValue)}</b></div>
            <div><span>Builder max</span><b className="lx-goldtext">{short(d.builderMaxLandPrice)}</b></div>
            <div><span>Your fee</span><b>{range(d.assignmentFeeRange[0], d.assignmentFeeRange[1])}</b></div>
          </div>
        )}

        <div className="lx-actions">
          <button className={`lx-btn ${shortlisted ? 'lx-btn-on' : 'lx-btn-gold'}`} onClick={onShort}>
            {shortlisted ? <><BookmarkCheck size={15} /> Shortlisted</> : <><Bookmark size={15} /> Add to shortlist</>}
          </button>
          {d && <a className="lx-btn" href={d.tranchiUrl} target="_blank" rel="noreferrer"><ExternalLink size={15} /> Open in Tranchi</a>}
          {d?.sourceUrl && <a className="lx-btn" href={d.sourceUrl} target="_blank" rel="noreferrer"><ExternalLink size={15} /> County record</a>}
          <button className="lx-btn" onClick={onOffer}><FileDown size={15} /> Comp / offer PDF</button>
          <button className="lx-btn" onClick={onShare}><Link2 size={15} /> Copy link</button>
          {sv && <a className="lx-btn" href={sv} target="_blank" rel="noreferrer"><ExternalLink size={15} /> Street View</a>}
          {gm && <a className="lx-btn" href={gm} target="_blank" rel="noreferrer"><MapIcon size={15} /> Google Maps</a>}
        </div>

        <section className="lx-sec">
          <h3>Builder fit</h3>
          <div className={`lx-fitbox ${BUILDABLE_CLASSES.has(zc) ? 'yes' : 'no'}`}>
            {BUILDABLE_CLASSES.has(zc)
              ? <>Residential zoning ({r.lot.zoning}) — a single-family builder can usually build here by right.</>
              : zc === 'unknown'
                ? <>Zoning is not on file for this property. Confirm it with the city before marketing to builders.</>
                : <>{ZONING_CLASS_LABEL[zc]} zoning ({r.lot.zoning}) — confirm what it allows by right before marketing to builders.</>}
          </div>
          <Row k="Land share of value" v={pct(landShare)} />
          {d ? <>
            <Row k="Builder max land price" v={<span className="lx-goldtext">{money(d.builderMaxLandPrice)}</span>} />
            <Row k="Builder max range" v={range(d.builderMaxRange[0], d.builderMaxRange[1])} />
            <Row k="Max contract price" v={money(d.maxContractPrice)} />
            <Row k="New-build comps nearby" v={d.newBuildComps ?? '—'} />
            <Row k="Median new-build price" v={money(d.medianNewBuildPrice)} />
            <Row k="Median new-build $/sqft" v={d.medianNewBuildPsf ? `$${number(d.medianNewBuildPsf, 0)}` : '—'} />
            <Row k="Home a builder would put here" v={d.targetSqft ? `~${number(d.targetSqft, 0)} sqft` : '—'} />
          </> : <>
            <Row k="Builder max land price" v={<span className="lx-pending">Pending data</span>} />
            <Row k="New-build comps nearby" v={<span className="lx-pending">Pending data</span>} />
          </>}
        </section>

        {d && d.teardownSignals.length > 0 && (
          <section className="lx-sec">
            <h3>Why it's a teardown</h3>
            <ul className="lx-list">{d.teardownSignals.map(x => <li key={x}>{x}</li>)}</ul>
          </section>
        )}

        {d && d.comps.length > 0 && (
          <section className="lx-sec">
            <h3>New-build sales nearby</h3>
            {d.comps.slice(0, 6).map(c => (
              <div key={`${c.address}-${c.sale_date}`} className="lx-comp">
                <span>{c.address}<small>{c.distance_mi != null ? `${number(c.distance_mi, 2)} mi · ` : ''}{dateLabel(c.sale_date)}{c.psf ? ` · $${number(c.psf, 0)}/sqft` : ''}</small></span>
                <b>{money(c.price)}</b>
              </div>
            ))}
          </section>
        )}

        <section className="lx-sec">
          <h3>Property</h3>
          <Row k="Lot" v={`${acresLabel(r.lot.acres)} · ${number(r.lot.squareFeet, 0)} sqft`} />
          <Row k="Zoning" v={r.lot.zoning ?? 'Not on file'} />
          <Row k="Existing house" v={r.building.livingArea ? `${number(r.building.livingArea, 0)} sqft${r.building.yearBuilt ? ` · built ${r.building.yearBuilt}` : ''}` : '—'} />
          <Row k="Beds / baths" v={r.building.bedrooms != null ? `${r.building.bedrooms} bd · ${r.building.bathrooms ?? '—'} ba` : '—'} />
          <Row k="Land use" v={r.propertyTypeDetail ?? '—'} />
        </section>

        <section className="lx-sec">
          <h3>Value</h3>
          <Row k="Assessor land value" v={money(r.assessment.landMarketValue)} />
          <Row k="Assessor total value" v={money(r.assessment.totalMarketValue)} />
          <Row k="Land value / acre" v={money(perAcre)} />
          {d?.equity != null && <Row k="Estimated equity" v={money(d.equity)} />}
          <Row k="Last sale" v={r.sale.price ? `${money(r.sale.price)} · ${dateLabel(r.sale.date)}` : '—'} />
          {d?.estimatedValueBasis && <p className="lx-muted lx-small">Est. value: {d.estimatedValueBasis}.</p>}
        </section>

        <section className="lx-sec">
          <h3>Seller signals</h3>
          <div className="lx-card-sig">{sig.reasons.map(x => <span key={x}>{x}</span>)}</div>
          <p className="lx-muted lx-small">Owner names and contact details are not part of this preview.</p>
        </section>

        {d && d.risks.length > 0 && (
          <section className="lx-sec">
            <h3>Risks</h3>
            <ul className="lx-list">{d.risks.map(x => <li key={x}>{x}</li>)}</ul>
          </section>
        )}

        {d && d.mustVerify.length > 0 && (
          <details className="lx-sec lx-details">
            <summary>Verify before contracting ({d.mustVerify.length})</summary>
            <ul className="lx-list">{d.mustVerify.map(x => <li key={x}>{x}</li>)}</ul>
            {d.wholesaleRule && <p className="lx-muted lx-small">State rule: {d.wholesaleRule}</p>}
          </details>
        )}

        <p className="lx-note">Underwritten {dateLabel((d?.asOf ?? r.cachedAt).slice(0, 10))}. Values are estimates from public records, not asking prices; verify zoning, lot lines and title before making an offer.</p>
      </div>
    </div>
  );
}
