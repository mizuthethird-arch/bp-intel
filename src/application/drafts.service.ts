import { randomUUID } from 'node:crypto';
import { withTransaction, type DbPool } from '@barpraza/service-kit';
import type { Logger } from 'pino';
import {
  draftPrompt,
  PROMPT_VERSION,
  type DraftKind,
  type DraftSubject,
  type DraftTone,
  type TranslationLocale,
} from '../domain/draft-prompt.js';
import {
  insertDraft,
  listDrafts,
  lockDraft,
  saveDecision,
  tokensSince,
  type DraftRow,
} from '../infrastructure/drafts.repository.js';
import type { CatalogClient } from '../infrastructure/platform-clients.js';
import type { LlmClient } from '../ports/providers.js';
import { audit, type Actor } from './actor.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const MENU_KINDS: DraftKind[] = ['description', 'translation'];

export type DraftRefusal =
  'not_found' | 'nothing_to_translate' | 'daily_limit' | 'unavailable' | 'already_accepted' | 'already_rejected';

export interface DraftRequest {
  kind: DraftKind;
  product_id: string;
  locale?: TranslationLocale | undefined;
  tone: DraftTone;
}

export interface DraftsDeps {
  pool: DbPool;
  logger: Logger;
  llm: LlmClient;
  catalog: CatalogClient;
  /** Tokens a venue can use in 24 hours. */
  dailyTokens: number;
  now: () => Date;
}

const viewOf = (row: DraftRow) => ({
  id: row.id,
  kind: row.kind,
  product_id: row.product_id,
  product_name: row.product_name,
  locale: row.locale,
  tone: row.tone,
  source_text: row.source_text,
  text: row.text,
  status: row.status,
  reject_reason: row.reject_reason,
  decided_by_name: row.decided_by_name,
  decided_at: row.decided_at?.toISOString() ?? null,
  created_at: row.created_at.toISOString(),
});

export type DraftView = ReturnType<typeof viewOf>;

/** Drafts of menu texts. Nothing reaches the menu until somebody accepts the draft. */
export function createDraftsService(deps: DraftsDeps) {
  const { pool, logger, catalog, now } = deps;

  const write = (request: DraftRequest, dish: DraftSubject) =>
    deps.llm.complete(draftPrompt(request.kind, request.locale ?? 'es', request.tone, dish)).catch((error: unknown) => {
      logger.warn({ err: error }, 'text provider failed');
      return null;
    });

  /** Locks an open draft while it is decided, so two people never decide the same one. */
  const decide = (
    actor: Actor,
    id: string,
    action: (draft: DraftRow) => Promise<Pick<DraftRow, 'status' | 'text' | 'reject_reason'>>,
  ): Promise<DraftView | DraftRefusal> =>
    withTransaction(pool, async (tx) => {
      const draft = await lockDraft(tx, actor.venueId, id);
      if (!draft) return 'not_found';
      if (draft.status !== 'draft') return `already_${draft.status}` as const;
      const decided = {
        ...draft,
        ...(await action(draft)),
        decided_by_name: actor.name || 'Personal',
        decided_at: now(),
      };
      await saveDecision(tx, decided, actor.staffId);
      await audit(tx, actor, {
        action: `intel.draft_${decided.status}`,
        entity: 'ai_generation',
        entityId: id,
        data: { kind: draft.kind, product_id: draft.product_id, locale: draft.locale },
      });
      return viewOf(decided);
    });

  return {
    list: async (venueId: string): Promise<DraftView[]> => (await listDrafts(pool, venueId)).map(viewOf),

    async create(actor: Actor, request: DraftRequest): Promise<DraftView | DraftRefusal> {
      const dish = await catalog.product(request.product_id);
      if (!dish) return 'not_found';
      if (request.kind === 'translation' && !dish.description) return 'nothing_to_translate';
      const used = await tokensSince(pool, actor.venueId, new Date(now().getTime() - DAY_MS));
      if (used >= deps.dailyTokens) return 'daily_limit';
      const completion = await write(request, dish);
      if (!completion) return 'unavailable';

      const row: DraftRow = {
        id: randomUUID(),
        kind: request.kind,
        product_id: request.product_id,
        product_name: dish.name,
        locale: request.locale ?? 'es',
        tone: request.tone,
        source_text: dish.description,
        text: completion.text,
        status: 'draft',
        reject_reason: null,
        decided_by_name: null,
        decided_at: null,
        created_at: now(),
      };
      await withTransaction(pool, (tx) =>
        insertDraft(tx, {
          ...row,
          venue_id: actor.venueId,
          prompt_version: PROMPT_VERSION,
          model: completion.model,
          tokens: completion.tokens,
          created_by: actor.staffId,
        }),
      );
      return viewOf(row);
    },

    /** Accepts a draft. A description or a translation is written to the menu, once. */
    accept: (actor: Actor, id: string, text: string) =>
      decide(actor, id, async (draft) => {
        if (MENU_KINDS.includes(draft.kind)) {
          await catalog.writeDescription(draft.product_id, {
            locale: draft.locale,
            description: text,
            staff_id: actor.staffId,
            staff_name: actor.name || 'Personal',
          });
        }
        return { status: 'accepted', text, reject_reason: null };
      }),

    reject: (actor: Actor, id: string, reason: string | null) =>
      decide(actor, id, (draft) => Promise.resolve({ status: 'rejected', text: draft.text, reject_reason: reason })),
  };
}

export type DraftsService = ReturnType<typeof createDraftsService>;
