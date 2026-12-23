import type { DbPool } from '@barpraza/service-kit';
import type { RowDataPacket } from 'mysql2';
import type { PoolConnection } from 'mysql2/promise';
import type { DraftKind, DraftTone, Locale } from '../domain/draft-prompt.js';

export interface DraftRow {
  id: string;
  kind: DraftKind;
  product_id: string;
  product_name: string;
  locale: Locale;
  source_text: string | null;
  text: string;
  tone: DraftTone;
  status: 'draft' | 'accepted' | 'rejected';
  reject_reason: string | null;
  decided_by_name: string | null;
  decided_at: Date | null;
  created_at: Date;
}

export interface NewDraft extends DraftRow {
  venue_id: string;
  prompt_version: string;
  model: string;
  tokens: number;
  created_by: string;
}

const COLUMNS = `id, kind, product_id, product_name, locale, tone, source_text, text, status, reject_reason,
  decided_by_name, decided_at, created_at`;

export async function insertDraft(tx: PoolConnection, draft: NewDraft): Promise<void> {
  await tx.query('INSERT INTO ai_generations SET ?', [draft]);
}

export async function lockDraft(tx: PoolConnection, venueId: string, id: string): Promise<DraftRow | null> {
  const [rows] = await tx.query<(RowDataPacket & DraftRow)[]>(
    `SELECT ${COLUMNS} FROM ai_generations WHERE venue_id = ? AND id = ? FOR UPDATE`,
    [venueId, id],
  );
  return rows[0] ?? null;
}

/** The last drafts of a venue, the newest first. */
export async function listDrafts(pool: DbPool, venueId: string): Promise<DraftRow[]> {
  const [rows] = await pool.query<(RowDataPacket & DraftRow)[]>(
    `SELECT ${COLUMNS} FROM ai_generations WHERE venue_id = ? ORDER BY created_at DESC, id LIMIT 50`,
    [venueId],
  );
  return rows;
}

/** Saves what somebody decided about a draft. */
export async function saveDecision(tx: PoolConnection, draft: DraftRow, staffId: string): Promise<void> {
  await tx.query(
    `UPDATE ai_generations
        SET status = ?, text = ?, reject_reason = ?, decided_by = ?, decided_by_name = ?, decided_at = ? WHERE id = ?`,
    [draft.status, draft.text, draft.reject_reason, staffId, draft.decided_by_name, draft.decided_at, draft.id],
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
