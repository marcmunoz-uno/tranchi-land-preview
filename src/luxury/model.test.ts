import { describe, expect, it } from 'vitest';
import { landRecords } from '../data/land';
import {
  categoryCounts, decodeShare, DEFAULT_LUX_FILTERS, encodeShare, filterParcels, inCategory, pointInRing, toCsv, zoningClass,
} from './model';

const ids = new Set(landRecords.map(r => r.id));

describe('zoningClass', () => {
  it('maps common codes and never guesses an unknown code into residential', () => {
    expect(zoningClass('RS-1')).toBe('single_family');
    expect(zoningClass('1F')).toBe('single_family');
    expect(zoningClass('2F')).toBe('two_family');
    expect(zoningClass('MF-2')).toBe('multifamily');
    expect(zoningClass('GI')).toBe('industrial');
    expect(zoningClass('LR')).toBe('commercial');
    expect(zoningClass('XYZ')).toBe('other');
    expect(zoningClass(null)).toBe('unknown');
  });
});

describe('filterParcels', () => {
  it('ANDs category tiles and teardown/vacant kinds', () => {
    const f = { ...DEFAULT_LUX_FILTERS, cats: ['buildable', 'large'] as const };
    const rows = filterParcels(landRecords, { ...f, cats: [...f.cats] }, null);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every(r => inCategory(r, 'buildable') && inCategory(r, 'large'))).toBe(true);
    const tear = filterParcels(landRecords, { ...DEFAULT_LUX_FILTERS, kind: 'teardown' }, null);
    expect(tear.every(r => r.validation.status === 'improved')).toBe(true);
  });

  it('tile counts equal what clicking the tile would show', () => {
    const counts = categoryCounts(landRecords, DEFAULT_LUX_FILTERS, null);
    expect(counts.large).toBe(filterParcels(landRecords, { ...DEFAULT_LUX_FILTERS, cats: ['large'] }, null).length);
  });

  it('keeps only parcels inside a drawn area', () => {
    const r = landRecords.find(x => x.address.lat != null)!;
    const { lat, lng } = r.address as { lat: number; lng: number };
    const ring: [number, number][] = [[lng - 0.001, lat - 0.001], [lng + 0.001, lat - 0.001], [lng + 0.001, lat + 0.001], [lng - 0.001, lat + 0.001]];
    expect(pointInRing(lng, lat, ring)).toBe(true);
    expect(filterParcels(landRecords, DEFAULT_LUX_FILTERS, ring).map(x => x.id)).toContain(r.id);
  });
});

describe('share URL', () => {
  it('round-trips filters, shortlist, selection and area', () => {
    const state = {
      filters: { ...DEFAULT_LUX_FILTERS, q: 'Cleveland', kind: 'vacant' as const, classes: ['single_family' as const], minAcres: '0.5', cats: ['level' as const], sort: 'acresDesc' as const },
      shortlist: [landRecords[0].id, landRecords[1].id], selected: landRecords[1].id, shortlistOnly: true,
      area: [[-81.7, 41.4], [-81.6, 41.4], [-81.6, 41.5]] as [number, number][],
    };
    const back = decodeShare(new URL(encodeShare('http://x/luxury.html', state)).search, ids);
    expect(back).toEqual(state);
  });

  it('drops unknown ids and values instead of failing', () => {
    const back = decodeShare('?sl=nope.' + landRecords[0].id + '&k=mansion&c=bogus&amin=-3&s=weird', ids);
    expect(back.shortlist).toEqual([landRecords[0].id]);
    expect(back.filters.kind).toBe('all');
    expect(back.filters.cats).toEqual([]);
    expect(back.filters.minAcres).toBe('');
    expect(back.filters.sort).toBe('signal');
  });
});

describe('toCsv', () => {
  it('has parcel columns only and neutralises formulas', () => {
    const csv = toCsv([{ ...landRecords[0], address: { ...landRecords[0].address, street: '=HYPERLINK("x")' } }]);
    const [head, row] = csv.split('\r\n');
    expect(head).not.toMatch(/owner|mail|phone|email/i);
    expect(row).toContain(`"'=HYPERLINK(""x"")"`);
  });
});
