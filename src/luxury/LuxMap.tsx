import { useEffect, useRef, useState } from 'react';
import { Map as MapLibreMap, NavigationControl, AttributionControl, LngLatBounds, Popup, type GeoJSONSource, type MapMouseEvent, type StyleSpecification } from 'maplibre-gl';
import { Check, Crosshair, Mountain, PenLine, ScanSearch, X } from 'lucide-react';
import { acresLabel, addressLabel, hasValidCoordinates } from '../lib/analysis';
import { zoningClass, type LuxRecord, type Ring } from './model';

export type Basemap = 'map' | 'satellite' | 'terrain';

/** Deal pins are red, like a live listing; clusters match. */
export const DEAL_RED = '#E5383B';
const shortMoney = (v: number | null | undefined) => (v == null ? '' : v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : `$${Math.round(v / 1e3)}k`);

const STYLE: StyleSpecification = {
  version: 8,
  glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
  sources: {
    street: { type: 'raster', tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}'], tileSize: 256, maxzoom: 16, attribution: 'Map © Esri, HERE, Garmin, OpenStreetMap contributors' },
    sat: { type: 'raster', tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'], tileSize: 256, maxzoom: 19, attribution: 'Imagery © Esri, Maxar, Earthstar Geographics' },
    satRoads: { type: 'raster', tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}'], tileSize: 256, maxzoom: 19 },
    satLabels: { type: 'raster', tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'], tileSize: 256, maxzoom: 19 },
    topo: { type: 'raster', tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}'], tileSize: 256, maxzoom: 19, attribution: 'Topo © Esri, USGS, NOAA' },
    dem: { type: 'raster-dem', tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'], tileSize: 256, encoding: 'terrarium', maxzoom: 15, attribution: 'Elevation: Mapzen Terrain Tiles (AWS)' },
  },
  layers: [
    { id: 'street', type: 'raster', source: 'street' },
    { id: 'sat', type: 'raster', source: 'sat', layout: { visibility: 'none' } },
    { id: 'topo', type: 'raster', source: 'topo', layout: { visibility: 'none' } },
    { id: 'relief', type: 'hillshade', source: 'dem', layout: { visibility: 'none' }, paint: { 'hillshade-exaggeration': 0.55, 'hillshade-shadow-color': '#1b2638', 'hillshade-highlight-color': '#ffffff' } },
    { id: 'satRoads', type: 'raster', source: 'satRoads', layout: { visibility: 'none' }, paint: { 'raster-opacity': 0.75 } },
    { id: 'satLabels', type: 'raster', source: 'satLabels', layout: { visibility: 'none' } },
  ],
};

/**
 * Google basemaps through the Map Tiles API (2D tiles): the same Google map,
 * satellite and terrain imagery as Browse Deals, drawn by MapLibre so clusters,
 * draw-area and "Search this view" keep working. Needs VITE_GOOGLE_MAPS_KEY with
 * the Map Tiles API enabled; without one (or if a session fails) the Esri style
 * above is used instead.
 */
const GOOGLE_KEY = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_GOOGLE_MAPS_KEY ?? '';
const GOOGLE_ATTRIB = `Map data ©${new Date().getFullYear()} Google`;

async function googleSession(key: string, mapType: 'roadmap' | 'satellite' | 'terrain', withRoads: boolean): Promise<string> {
  const res = await fetch(`https://tile.googleapis.com/v1/createSession?key=${encodeURIComponent(key)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mapType, language: 'en-US', region: 'US', scale: 'scaleFactor2x', highDpi: true, ...(withRoads ? { layerTypes: ['layerRoadmap'] } : {}) }),
  });
  if (!res.ok) throw new Error(`Map Tiles session ${mapType}: HTTP ${res.status}`);
  const { session } = await res.json() as { session?: string };
  if (!session) throw new Error(`Map Tiles session ${mapType}: no session`);
  return session;
}

/** The map style: Google tiles when a key works, otherwise the Esri fallback. */
async function loadStyle(): Promise<StyleSpecification> {
  if (!GOOGLE_KEY) return STYLE;
  try {
    const [road, sat, terrain] = await Promise.all([
      googleSession(GOOGLE_KEY, 'roadmap', false),
      googleSession(GOOGLE_KEY, 'satellite', true), // satellite + roads and labels (hybrid)
      googleSession(GOOGLE_KEY, 'terrain', true),
    ]);
    const tiles = (session: string) => [`https://tile.googleapis.com/v1/2dtiles/{z}/{x}/{y}?session=${session}&key=${encodeURIComponent(GOOGLE_KEY)}`];
    return {
      ...STYLE,
      sources: {
        street: { type: 'raster', tiles: tiles(road), tileSize: 256, maxzoom: 22, attribution: GOOGLE_ATTRIB },
        sat: { type: 'raster', tiles: tiles(sat), tileSize: 256, maxzoom: 22, attribution: `Imagery ©${new Date().getFullYear()} Google` },
        topo: { type: 'raster', tiles: tiles(terrain), tileSize: 256, maxzoom: 22, attribution: GOOGLE_ATTRIB },
        dem: STYLE.sources.dem,
      },
      layers: STYLE.layers.filter(l => l.id !== 'satRoads' && l.id !== 'satLabels'),
    };
  } catch (e) {
    console.warn('[LuxMap] Google tiles unavailable, using Esri:', e);
    return STYLE;
  }
}

const FIT_PAD = { top: 70, bottom: 70, left: 60, right: 190 };
type Props = {
  records: LuxRecord[];
  shortlist: ReadonlySet<string>;
  selectedId: string | null;
  focusKey: number;
  onSelect: (id: string) => void;
  area: Ring | null;
  onArea: (ring: Ring | null) => void;
};

export function LuxMap({ records, shortlist, selectedId, focusKey, onSelect, area, onArea }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const [ready, setReady] = useState(false);
  const [google, setGoogle] = useState(false);
  const [basemap, setBasemap] = useState<Basemap>('map');
  const [relief, setRelief] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const [draft, setDraft] = useState<Ring>([]);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const drawingRef = useRef(false);
  drawingRef.current = drawing;
  const draftRef = useRef<Ring>([]);
  draftRef.current = draft;

  useEffect(() => {
    if (!box.current || map.current) return;
    let cancelled = false;
    let cleanup = () => { cancelled = true; };
    loadStyle().then(style => {
    if (cancelled || !box.current) return;
    const m = new MapLibreMap({
      container: box.current, style, center: [-84.5, 37.5], zoom: 4, minZoom: 2, maxZoom: 19,
      dragRotate: false, pitchWithRotate: false, attributionControl: false,
    });
    m.addControl(new NavigationControl({ showCompass: false }), 'top-right');
    m.addControl(new AttributionControl({ compact: true }), 'bottom-right');
    m.on('load', () => {
      m.addSource('parcels', { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, cluster: true, clusterRadius: 44, clusterMaxZoom: 12, promoteId: 'id' });
      m.addSource('area', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      m.addLayer({ id: 'area-fill', type: 'fill', source: 'area', filter: ['==', '$type', 'Polygon'], paint: { 'fill-color': '#C9A84C', 'fill-opacity': 0.1 } });
      m.addLayer({ id: 'area-line', type: 'line', source: 'area', paint: { 'line-color': '#C9A84C', 'line-width': 2.5, 'line-dasharray': [2, 1.2] } });
      m.addLayer({ id: 'area-pts', type: 'circle', source: 'area', filter: ['==', '$type', 'Point'], paint: { 'circle-radius': 5, 'circle-color': '#fff', 'circle-stroke-color': '#C9A84C', 'circle-stroke-width': 2 } });
      m.addLayer({ id: 'clusters', type: 'circle', source: 'parcels', filter: ['has', 'point_count'], paint: {
        'circle-color': DEAL_RED, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2, 'circle-opacity': 0.94,
        'circle-radius': ['step', ['get', 'point_count'], 15, 20, 19, 100, 24],
      } });
      m.addLayer({ id: 'cluster-count', type: 'symbol', source: 'parcels', filter: ['has', 'point_count'], layout: {
        'text-field': ['get', 'point_count_abbreviated'], 'text-font': ['Open Sans Semibold'], 'text-size': 12, 'text-allow-overlap': true,
      }, paint: { 'text-color': '#ffffff' } });
      m.addLayer({ id: 'pts', type: 'circle', source: 'parcels', filter: ['!', ['has', 'point_count']], paint: {
        'circle-color': DEAL_RED,
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 6, 10, 8, 14, 10, 18, 13],
        'circle-stroke-color': ['case', ['get', 'sl'], '#F2D27A', '#ffffff'],
        'circle-stroke-width': ['case', ['get', 'sl'], 3.5, 2],
      } });
      m.addLayer({ id: 'pts-sel', type: 'circle', source: 'parcels', filter: ['==', ['get', 'id'], ''], paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 11, 14, 14, 18, 19], 'circle-color': 'rgba(201,168,76,.18)',
        'circle-stroke-color': '#C9A84C', 'circle-stroke-width': 3,
      } });

      const pop = new Popup({ closeButton: false, closeOnClick: false, offset: 12, className: 'lux-pop' });
      m.on('mousemove', 'pts', (e) => {
        if (drawingRef.current) return;
        m.getCanvas().style.cursor = 'pointer';
        const p = e.features?.[0]?.properties as Record<string, string> | undefined;
        if (!p) return;
        pop.setLngLat(e.lngLat).setHTML(`<b>${p.label}</b><span>${p.facts}</span>`).addTo(m);
      });
      m.on('mouseleave', 'pts', () => { m.getCanvas().style.cursor = ''; pop.remove(); });
      m.on('click', 'pts', (e) => {
        if (drawingRef.current) return;
        const id = e.features?.[0]?.properties?.id;
        if (id) onSelectRef.current(String(id));
      });
      m.on('click', 'clusters', async (e) => {
        if (drawingRef.current) return;
        const f = e.features?.[0];
        if (!f) return;
        const zoom = await (m.getSource('parcels') as GeoJSONSource).getClusterExpansionZoom(f.properties!.cluster_id);
        m.easeTo({ center: (f.geometry as GeoJSON.Point).coordinates as [number, number], zoom });
      });
      m.on('mouseenter', 'clusters', () => { m.getCanvas().style.cursor = 'pointer'; });
      m.on('mouseleave', 'clusters', () => { m.getCanvas().style.cursor = ''; });
      setReady(true);
    });
    map.current = m;
    setGoogle(style !== STYLE);
    const ro = new ResizeObserver(() => m.resize());
    ro.observe(box.current);
    cleanup = () => { ro.disconnect(); m.remove(); map.current = null; };
    });
    return () => cleanup();
  }, []);

  // Parcels → GeoJSON
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    const features = records.filter(hasValidCoordinates).map(r => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [r.address.lng!, r.address.lat!] },
      properties: {
        id: r.id, zc: zoningClass(r.lot.zoning), sl: shortlist.has(r.id), label: addressLabel(r),
        facts: [
          r.deal?.estimatedValue != null ? `Est. ${shortMoney(r.deal.estimatedValue)}` : '',
          r.deal?.builderMaxLandPrice != null ? `Builder max ${shortMoney(r.deal.builderMaxLandPrice)}` : '',
          acresLabel(r.lot.acres),
          r.lot.zoning ? `Zoning ${r.lot.zoning}` : '',
        ].filter(Boolean).join(' · '),
      },
    }));
    (m.getSource('parcels') as GeoJSONSource).setData({ type: 'FeatureCollection', features });
  }, [records, shortlist, ready]);

  // Fit to the result set when it changes (not when only the shortlist does).
  const idsKey = records.map(r => r.id).join('|');
  useEffect(() => {
    const m = map.current;
    if (!m || !ready || area) return;
    const pts = records.filter(hasValidCoordinates);
    if (!pts.length) return;
    const b = new LngLatBounds();
    pts.forEach(r => b.extend([r.address.lng!, r.address.lat!]));
    m.fitBounds(b, { padding: FIT_PAD, maxZoom: 14, duration: 500 });
  }, [idsKey, ready]);

  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    m.setFilter('pts-sel', ['==', ['get', 'id'], selectedId ?? '']);
  }, [selectedId, ready]);

  // Fly to a parcel picked from the list.
  useEffect(() => {
    const m = map.current;
    if (!m || !ready || !selectedId || !focusKey) return;
    const r = records.find(x => x.id === selectedId);
    if (r && hasValidCoordinates(r)) m.easeTo({ center: [r.address.lng!, r.address.lat!], zoom: Math.max(m.getZoom(), 16), duration: 600 });
  }, [focusKey]);

  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    const vis = (id: string, on: boolean) => { if (m.getLayer(id)) m.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'); };
    vis('street', basemap === 'map');
    vis('sat', basemap === 'satellite');
    vis('satRoads', basemap === 'satellite');
    vis('satLabels', basemap === 'satellite');
    vis('topo', basemap === 'terrain');
    vis('relief', relief);
  }, [basemap, relief, ready]);

  // Area outline (drawn draft or applied area).
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    const ring = drawing ? draft : area ?? [];
    const features: GeoJSON.Feature[] = [];
    if (ring.length >= 3) features.push({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]]] } });
    else if (ring.length === 2) features.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: ring } });
    if (drawing) ring.forEach(pt => features.push({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: pt } }));
    (m.getSource('area') as GeoJSONSource).setData({ type: 'FeatureCollection', features });
  }, [draft, area, drawing, ready]);

  // Draw mode: click adds a corner, double-click or Finish closes the shape.
  useEffect(() => {
    const m = map.current;
    if (!m || !ready || !drawing) return;
    m.doubleClickZoom.disable();
    m.getCanvas().style.cursor = 'crosshair';
    const add = (e: MapMouseEvent) => setDraft(d => [...d, [e.lngLat.lng, e.lngLat.lat]]);
    const finish = (e: MapMouseEvent) => {
      e.preventDefault();
      const ring = draftRef.current.slice(0, -1); // the second click of the double-click
      if (ring.length >= 3) { onArea(ring); setDraft([]); setDrawing(false); } else setDraft(ring);
    };
    m.on('click', add);
    m.on('dblclick', finish);
    return () => { m.off('click', add); m.off('dblclick', finish); m.getCanvas().style.cursor = ''; setTimeout(() => m.doubleClickZoom.enable(), 0); };
  }, [drawing, ready]);

  const finishDraw = () => { if (draft.length >= 3) onArea(draft); setDraft([]); setDrawing(false); };
  const searchView = () => {
    const b = map.current?.getBounds();
    if (!b) return;
    onArea([[b.getWest(), b.getSouth()], [b.getEast(), b.getSouth()], [b.getEast(), b.getNorth()], [b.getWest(), b.getNorth()]]);
  };
  const fitAll = () => {
    const m = map.current, pts = records.filter(hasValidCoordinates);
    if (!m || !pts.length) return;
    const b = new LngLatBounds();
    pts.forEach(r => b.extend([r.address.lng!, r.address.lat!]));
    m.fitBounds(b, { padding: FIT_PAD, maxZoom: 14, duration: 500 });
  };

  return (
    <div className="lx-map">
      <div ref={box} className="lx-map-canvas" aria-label="Map of matching parcels" />
      <div className="lx-map-tl">
        {!drawing ? (
          <button className="lx-glass" onClick={() => { setDraft([]); setDrawing(true); }}><PenLine size={15} /> Draw area</button>
        ) : (
          <>
            <span className="lx-glass lx-hint">Click to add corners · double-click to finish</span>
            <button className="lx-glass lx-gold" onClick={finishDraw} disabled={draft.length < 3}><Check size={15} /> Finish</button>
            <button className="lx-glass" onClick={() => { setDraft([]); setDrawing(false); }}><X size={15} /> Cancel</button>
          </>
        )}
        {area && !drawing && <button className="lx-glass" onClick={() => onArea(null)}><X size={15} /> Clear area</button>}
        {!drawing && <button className="lx-glass" onClick={searchView}><ScanSearch size={15} /> Search this view</button>}
      </div>
      <button className="lx-glass lx-fit" onClick={fitAll} title="Show all matching parcels" aria-label="Show all matching parcels"><Crosshair size={16} /></button>
      <div className="lx-map-bl">
        <div className="lx-seg lx-glass-seg" role="group" aria-label="Basemap">
          {(['map', 'satellite', 'terrain'] as const).map(b => (
            <button key={b} className={basemap === b ? 'on' : ''} onClick={() => setBasemap(b)}>{b === 'map' ? 'Map' : b === 'satellite' ? 'Satellite' : 'Terrain'}</button>
          ))}
        </div>
        <button className={`lx-glass ${relief ? 'lx-gold' : ''}`} onClick={() => setRelief(v => !v)} aria-pressed={relief} title="Shaded relief from elevation data">
          <Mountain size={15} /> Relief
        </button>
      </div>
      {google && <span className="lx-google-mark" aria-label="Google">Google</span>}
      <div className="lx-legend">
        <span><i style={{ background: DEAL_RED }} />Luxury deal</span>
        <span><i className="lx-legend-sl" />Shortlisted</span>
      </div>
      {!ready && <div className="lx-map-state">Loading map…</div>}
    </div>
  );
}
