import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFixturesProvider } from '../../src/adapters/fixtures-http.js';
import { addDays, madridDay } from '../../src/domain/madrid-day.js';
import { startHttpServer } from '../http-server.js';
import { startWiremock, type Wiremock } from '../wiremock.js';

let wiremock: Wiremock;
beforeAll(async () => {
  wiremock = await startWiremock('fixtures');
});
afterAll(() => wiremock.stop());

describe('fixtures contract against the mock', () => {
  it('reads the coming matches', async () => {
    const [match] = await createFixturesProvider(wiremock.url).matches();
    expect(match).toMatchObject({ competition: 'LaLiga EA Sports', home: 'Celta', away: 'Deportivo' });
    expect(match?.kickoff.slice(0, 10)).toBe(addDays(madridDay(new Date()), 1));
  });

  it('rejects when the provider refuses or sends another shape', async () => {
    const refusing = await startHttpServer(() => ({ status: 404, body: { error: 'competition_not_found' } }));
    await expect(createFixturesProvider(refusing.url).matches()).rejects.toThrow('404');
    await refusing.close();
    const broken = await startHttpServer(() => ({ status: 200, body: { matches: [{ id: 'x' }] } }));
    await expect(createFixturesProvider(broken.url).matches()).rejects.toThrow();
    await broken.close();
  });
});
