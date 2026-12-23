import type { DbPool } from '@barpraza/service-kit';
import type { RowDataPacket } from 'mysql2';
import type { PoolConnection } from 'mysql2/promise';
import type { DraftKind, Locale } from '../domain/draft-prompt.js';

export interface DraftRow {
  id: string;
  kind: DraftKind;
  product_id: string;
  product_name: string;
  locale: Locale;
  source_text: string | null;
  text: string;
  status: 'draft' | 'accepted';
  created_at: Date;
}

export interface NewDraft extends DraftRow {
  venue_id: string;
  prompt_version: string;
  model: string;
  tokens: number;
  created_by: string;
}

export async function insertDraft(tx: PoolConnection, draft: NewDraft): Promise<void> {
  await tx.query('INSERT INTO ai_generations SET ?', [draft]);
}

export async function lockDraft(tx: PoolConnection, venueId: string, id: string): Promise<DraftRow | null> {
  const [rows] = await tx.query<(RowDataPacket & DraftRow)[]>(
    `SELECT id, kind, product_id, product_name, locale, source_text, text, status, created_at
       FROM ai_generations WHERE venue_id = ? AND id = ? FOR UPDATE`,
    [venueId, id],
  );
  return rows[0] ?? null;
}

export async function acceptDraft(tx: PoolConnection, id: string, text: string, by: string, at: Date): Promise<void> {
  await tx.query(
    "UPDATE ai_generations SET status = 'accepted', text = ?, accepted_by = ?, accepted_at = ? WHERE id = ?",
    [text, by, at, id],
  );
}

/** The tokens a venue has used since an instant. */
export async function tokensSince(pool: DbPool, venueId: string, since: Date): Promise<number> {
  const [rows] = await pool.query<(RowDataPacket & { tokens: string | null })[]>(
    'SELECT SUM(tokens) AS tokens FROM ai_generations WHERE venue_id = ? AND created_at >= ?',
    [venueId, since],
  );
  return Number(rows[0]?.tokens ?? 0);
}
