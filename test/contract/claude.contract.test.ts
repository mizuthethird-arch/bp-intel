import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createClaudeLlm } from '../../src/adapters/claude-llm.js';
import { startHttpServer } from '../http-server.js';
import { startWiremock, type Wiremock } from '../wiremock.js';

let wiremock: Wiremock;
beforeAll(async () => {
  wiremock = await startWiremock('claude-api');
});
afterAll(() => wiremock.stop());

const llm = (url: string) => createClaudeLlm({ url, apiKey: 'mock', model: 'test-model' });
const answer = (text: string, stop_reason = 'end_turn') => ({
  id: 'msg_1',
  type: 'message',
  role: 'assistant',
  model: 'test-model',
  content: [
    { type: 'thinking', thinking: '', signature: 's' },
    { type: 'text', text },
  ],
  stop_reason,
  stop_sequence: null,
  usage: { input_tokens: 1, output_tokens: 1 },
});

describe('text provider contract against the mock', () => {
  it('returns the text, the model and the tokens used', async () => {
    const completion = await llm(wiremock.url).complete({ system: 'rules', user: 'dish' });
    expect(completion).toMatchObject({ text: 'Pulpo á feira con patacas, el plato de la casa.', tokens: 26 });
    const request = JSON.parse((await wiremock.lastRequest()).body) as Record<string, unknown>;
    expect(request).toMatchObject({
      model: 'test-model',
      system: 'rules',
      messages: [{ role: 'user', content: 'dish' }],
      output_config: { effort: 'low' },
      fallbacks: 'default',
    });
  });

  it('rejects when the provider is overloaded', async () => {
    await expect(llm(wiremock.url).complete({ system: 'rules', user: 'error-case' })).rejects.toThrow('Overloaded');
  });

  it.each([
    ['a refusal', answer('', 'refusal')],
    ['a cut text', answer('Pulpo', 'max_tokens')],
    ['an empty text', answer('  ')],
    ['a text that is too long for the menu', answer('a'.repeat(501))],
  ])('rejects %s', async (_name, body) => {
    const server = await startHttpServer(() => ({ status: 200, body }));
    await expect(llm(server.url).complete({ system: 'rules', user: 'dish' })).rejects.toThrow('no usable text');
    await server.close();
  });
});
