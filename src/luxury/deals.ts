import raw from '../../data/luxury-deals.json';
import type { LuxRecord } from './model';

/** Production luxury_wholesale deals (scripts/export_luxury_deals.py). No owner identity or contact fields. */
export const dealDataset = raw as unknown as { generatedAt: string; recordCount: number; records: LuxRecord[] };
export const dealRecords: LuxRecord[] = dealDataset.records;
