import type { Express, Response } from 'express';
import { z } from 'zod';
import type { DraftRefusal, DraftsService, DraftView } from '../application/drafts.service.js';
import { ServiceUnavailable } from '../infrastructure/internal-api.js';
import type { IsEnabled } from '../infrastructure/platform-clients.js';
import { actorOf } from './actor.js';
import { readBody, refuse } from './body.js';
import { requireCsrf, type CsrfOptions } from './csrf.js';
import { requireFlag, type Auth } from './guards.js';

const FLAG = 'intel.ai_drafts';

const createSchema = z
  .strictObject({
    kind: z.enum(['description', 'translation', 'caption', 'prep_note']),
    product_id: z.string().min(1).max(36),
    locale: z.enum(['gl', 'en', 'pt']).optional(),
  })
  .refine((body) => (body.kind === 'translation') === (body.locale !== undefined));
const acceptSchema = z.strictObject({ text: z.string().trim().min(1).max(500) });

const REFUSALS: Record<DraftRefusal, [status: number, code: string, message: string]> = {
  not_found: [404, 'not_found', 'Not found'],
  nothing_to_translate: [422, 'nothing_to_translate', 'The dish has no description to translate'],
  daily_limit: [429, 'ai_daily_limit', 'The limit of the day is reached'],
  unavailable: [503, 'ai_unavailable', 'The text cannot be drafted now'],
  already_accepted: [409, 'already_accepted', 'This draft was already accepted'],
};

export interface DraftRouteDeps {
  drafts: DraftsService;
  auth: Auth;
  csrf: CsrfOptions;
  staffCookie: string;
  isEnabled: IsEnabled;
}

/** Registers drafting a menu text and accepting it (catalog.manage). */
export function registerDraftRoutes(app: Express, deps: DraftRouteDeps): void {
  const { drafts, auth, staffCookie } = deps;
  const guards = [auth.requireStaff('catalog.manage'), requireCsrf(deps.csrf), requireFlag(deps.isEnabled, FLAG)];

  const answer = async (res: Response, status: number, result: Promise<DraftView | DraftRefusal>): Promise<void> => {
    try {
      const draft = await result;
      if (typeof draft === 'string') refuse(res, ...REFUSALS[draft]);
      else res.status(status).json(draft);
    } catch (error) {
      if (!(error instanceof ServiceUnavailable)) throw error;
      refuse(res, 502, 'catalog_unavailable', 'The menu cannot be reached now');
    }
  };

  app.post('/api/v1/ai/drafts', ...guards, async (req, res) => {
    const body = readBody(req, res, createSchema, 'kind, product_id and, only for a translation, locale');
    if (body === null) return;
    await answer(res, 201, drafts.create(actorOf(req, res, staffCookie), body));
  });

  app.post('/api/v1/ai/drafts/:id/accept', ...guards, async (req, res) => {
    const body = readBody(req, res, acceptSchema, 'text is 1 to 500 characters');
    if (body === null) return;
    await answer(res, 200, drafts.accept(actorOf(req, res, staffCookie), String(req.params['id']), body.text));
  });
}
