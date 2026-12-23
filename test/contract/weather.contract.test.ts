import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWeatherProvider } from '../../src/adapters/weather-http.js';
import { addDays, madridDay } from '../../src/domain/madrid-day.js';
import { startHttpServer } from '../http-server.js';
import { startWiremock, type Wiremock } from '../wiremock.js';

let wiremock: Wiremock;
beforeAll(async () => {
  wiremock = await startWiremock('weather');
});
afterAll(() => wiremock.stop());

const provider = (municipality: string, url = wiremock.url) =>
  createWeatherProvider({ url, municipality, apiKey: 'mock' });

describe('weather contract against the mock', () => {
  it('reads the coming days through the link of the first answer', async () => {
    const days = await provider('15030').forecast();
    expect(days).toHaveLength(3);
    expect(days[1]).toEqual({
      day: addDays(madridDay(new Date()), 1),
      rain_probability: 80,
      temp_min_c: 9,
      temp_max_c: 15,
    });
  });

  it('rejects when the municipality has no data', async () => {
    await expect(provider('00000').forecast()).rejects.toThrow('404');
  });

  it('rejects an answer of another shape', async () => {
    const server = await startHttpServer(() => ({ status: 200, body: { estado: 200 } }));
    await expect(provider('15030', server.url).forecast()).rejects.toThrow();
    await server.close();
  });
});
