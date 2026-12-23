import Anthropic from '@anthropic-ai/sdk';
import type { LlmClient } from '../ports/providers.js';

const TIMEOUT_MS = 12_000;
const MAX_TOKENS = 4000;
const MAX_TEXT = 500;

export interface ClaudeSettings {
  url: string;
  apiKey: string;
  model: string;
}

/** The text writer on the Anthropic Messages API. A refusal is answered by the fallback model of the provider. */
export function createClaudeLlm({ url, apiKey, model }: ClaudeSettings): LlmClient {
  const client = new Anthropic({ baseURL: url, apiKey, timeout: TIMEOUT_MS, maxRetries: 0 });
  return {
    async complete(prompt) {
      const answer = await client.beta.messages.create({
        model,
        max_tokens: MAX_TOKENS,
        output_config: { effort: 'low' },
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system: prompt.system,
        messages: [{ role: 'user', content: prompt.user }],
      });
      const text = answer.content
        .map((block) => (block.type === 'text' ? block.text : ''))
        .join('')
        .trim();
      if (answer.stop_reason !== 'end_turn' || text === '' || text.length > MAX_TEXT) {
        throw new Error(`no usable text, stop reason ${String(answer.stop_reason)}`);
      }
      return { text, model: answer.model, tokens: answer.usage.input_tokens + answer.usage.output_tokens };
    },
  };
}
