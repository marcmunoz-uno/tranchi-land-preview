#!/usr/bin/env python3
"""Export Tranchi production luxury-wholesale deals for the luxury map (variant 3).

Read-only SELECT against production TiDB (credentials from ~/.tranchi/tidb.env).
Owner identity/contact fields, buyer/seller names and lender details are never
exported. Missing coordinates are filled from the US Census batch geocoder
(public property addresses only).

Usage: python3 scripts/export_luxury_deals.py [--include-inactive]
"""
import argparse
import csv
import io
import json
import os
import urllib.request
import uuid
from datetime import datetime, timezone
from pathlib import Path

import pymysql

OUT = Path(__file__).resolve().parent.parent / 'data' / 'luxury-deals.json'
FIELDS = (
    'id,address,city,state,zipCode,price,priceSource,propertyType,bedrooms,bathrooms,'
    'squareFeet,yearBuilt,market,imageUrls,tags,isActive,leadStatus,parcelNumber,'
    'sourceUrl,absenteeOwner,lastSalePrice,lastSaleDate,marketValue,estimatedEquity,'
    'geocodeLat,geocodeLng,distressMeta,createdAt'
)
TAG_FLAGS = {'absentee': 'absenteeOwner', 'estate_trust': 'trustOwned', 'inherited': 'inherited'}


def env():
    path = Path.home() / '.tranchi' / 'tidb.env'
    vals = dict(os.environ)
    for line in path.read_text().splitlines():
        if '=' in line and not line.lstrip().startswith('#'):
            k, v = line.split('=', 1)
            vals.setdefault(k.strip(), v.strip().strip('"\''))
    return vals


def num(v):
    try:
        return None if v is None or isinstance(v, bool) else float(v)
    except (TypeError, ValueError):
        return None


def census_geocode(rows):
    """Return {id: (lat, lng)} from the Census batch geocoder."""
    buf = io.StringIO()
    w = csv.writer(buf)
    for r in rows:
        w.writerow([r['id'], r['address'], r['city'], r['state'], r['zipCode'] or ''])
    boundary = uuid.uuid4().hex
    body = (
        f'--{boundary}\r\nContent-Disposition: form-data; name="benchmark"\r\n\r\nPublic_AR_Current\r\n'
        f'--{boundary}\r\nContent-Disposition: form-data; name="addressFile"; filename="a.csv"\r\n'
        f'Content-Type: text/csv\r\n\r\n{buf.getvalue()}\r\n--{boundary}--\r\n'
    ).encode()
    req = urllib.request.Request(
        'https://geocoding.geo.census.gov/geocoder/locations/addressbatch', data=body,
        headers={'Content-Type': f'multipart/form-data; boundary={boundary}', 'User-Agent': 'land-preview-export'})
    out = {}
    with urllib.request.urlopen(req, timeout=120) as resp:
        for rec in csv.reader(io.StringIO(resp.read().decode())):
            if len(rec) >= 6 and rec[2] == 'Match' and rec[5]:
                lng, lat = rec[5].split(',')
                out[str(rec[0])] = (float(lat), float(lng))
    return out


def shape(r, coords):
    dm = json.loads(r['distressMeta'] or '{}')
    lw = dm.get('luxury_wholesale') or {}
    bd = dm.get('batchdata') or {}
    sig = lw.get('seller_signals') or {}
    tags = [t for t in (r['tags'] or '').split(',') if t]
    flags = set(bd.get('flags') or [])
    flags.update(TAG_FLAGS[t] for t in tags if t in TAG_FLAGS)
    if r['absenteeOwner'] or sig.get('absentee'):
        flags.add('absenteeOwner')
    if sig.get('trust_or_estate'):
        flags.add('trustOwned')
    lat, lng = (num(r['geocodeLat']), num(r['geocodeLng']))
    if lat is None or lng is None:
        lat, lng = coords.get(str(r['id']), (None, None))
    lot_sqft = num(lw.get('lot_sqft'))
    land = num(lw.get('assessor_land_value'))
    impr = num(lw.get('assessor_improvement_value'))
    photos = json.loads(r['imageUrls'] or '[]')
    fee = lw.get('assignment_fee_range') or [None, None]
    bmr = lw.get('builder_max_land_price_range') or [None, None]
    return {
        'id': str(r['id']),
        'apn': r['parcelNumber'] or bd.get('apn'),
        'address': {
            'street': r['address'], 'city': r['city'], 'state': r['state'], 'zip': r['zipCode'],
            'county': None, 'countyFips': bd.get('fipsCode'), 'lat': lat, 'lng': lng,
            'geoStatus': 'tranchi' if r['geocodeLat'] is not None else ('census' if lat is not None else None),
        },
        'propertyTypeDetail': r['propertyType'],
        'landUseCode': None,
        'lot': {
            'acres': round(lot_sqft / 43560, 4) if lot_sqft else None,
            'squareFeet': round(lot_sqft) if lot_sqft else None,
            'frontageFeet': None, 'depthFeet': None,
            'zoning': lw.get('zoning_district') or None,
            'topography': None,
        },
        'building': {
            'livingArea': num(r['squareFeet']), 'buildingArea': None, 'yearBuilt': num(r['yearBuilt']),
            'units': None, 'stories': None, 'bedrooms': num(r['bedrooms']), 'bathrooms': num(r['bathrooms']), 'totalRooms': None,
        },
        'assessment': {
            'landMarketValue': land,
            'totalMarketValue': (land or 0) + (impr or 0) if land is not None else num(r['marketValue']),
            'assessedLandValue': None,
        },
        'sale': {
            'price': num(r['lastSalePrice']), 'date': str(r['lastSaleDate'])[:10] if r['lastSaleDate'] else None,
            'transactionType': None, 'transactionTypeCode': None, 'priceCodeDescription': None,
        },
        'flags': sorted(flags),
        'ownerOccupied': False if 'absenteeOwner' in flags else None,
        'cachedAt': str(lw.get('as_of') or r['createdAt'])[:10],
        'validation': {
            'status': 'improved', 'score': 0,
            'reasons': ['Teardown: an existing house a builder would replace.'],
            'fieldCompleteness': 100,
        },
        'deal': {
            'active': bool(r['isActive']),
            'tranchiUrl': f"https://tranchi.ai/properties/on-market?highlight={r['id']}",
            'sourceUrl': r['sourceUrl'],
            'photo': photos[0] if photos else None,
            'estimatedValue': num(lw.get('estimated_value')) or num(r['price']),
            'estimatedValueBasis': lw.get('estimated_value_basis'),
            'builderMaxLandPrice': num(lw.get('builder_max_land_price')),
            'builderMaxRange': [num(bmr[0]), num(bmr[1])],
            'maxContractPrice': num(lw.get('max_contract_price')),
            'assignmentFeeRange': [num(fee[0]), num(fee[1])],
            'exitValue': num(lw.get('exit_value')),
            'medianNewBuildPrice': num(lw.get('median_new_build_price')),
            'medianNewBuildPsf': num(lw.get('median_new_build_psf')),
            'newBuildComps': lw.get('new_build_comps'),
            'targetSqft': num(lw.get('target_sqft')),
            'landShare': num(lw.get('land_share')),
            'comps': [
                {k: c.get(k) for k in ('address', 'distance_mi', 'price', 'psf', 'sale_date')}
                for c in (lw.get('comps_used') or [])
            ],
            'teardownSignals': lw.get('teardown_signals') or [],
            'risks': lw.get('risks') or [],
            'mustVerify': lw.get('must_verify') or [],
            'zoningNote': lw.get('zoning_note'),
            'wholesaleRule': (lw.get('wholesale_rule') or {}).get('rule'),
            'equity': num(r['estimatedEquity']),
            'asOf': lw.get('as_of'),
        },
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--include-inactive', action='store_true')
    args = ap.parse_args()
    e = env()
    conn = pymysql.connect(host=e['TIDB_HOST'], port=int(e['TIDB_PORT']), user=e['TIDB_USER'],
                           password=e['TIDB_PASSWORD'], database=e['TIDB_DATABASE'], ssl={'ssl': {}},
                           cursorclass=pymysql.cursors.DictCursor, read_timeout=60)
    where = "dealCategory='luxury_wholesale'" + ('' if args.include_inactive else ' AND isActive=1')
    with conn.cursor() as cur:
        cur.execute(f'SELECT {FIELDS} FROM on_market_properties WHERE {where} ORDER BY id')
        rows = cur.fetchall()
    conn.close()
    missing = [r for r in rows if r['geocodeLat'] is None or r['geocodeLng'] is None]
    coords = census_geocode(missing) if missing else {}
    records = [shape(r, coords) for r in rows]
    geocoded = sum(1 for x in records if x['address']['lat'] is not None)
    states = {}
    for x in records:
        states[x['address']['state']] = states.get(x['address']['state'], 0) + 1
    OUT.write_text(json.dumps({
        'dataset': 'Tranchi luxury wholesale deals',
        'source': 'Read-only export of production on_market_properties (dealCategory=luxury_wholesale)',
        'market': 'Luxury teardown → builder',
        'markets': [{'id': k, 'records': v} for k, v in sorted(states.items())],
        'generatedAt': datetime.now(timezone.utc).isoformat(),
        'recordCount': len(records),
        'privacy': 'No owner identity/contact, buyer/seller names or lender details.',
        'records': records,
    }, indent=1))
    print(f'{len(records)} deals, {geocoded} with coordinates ({len(coords)} from Census) -> {OUT}')


if __name__ == '__main__':
    main()
