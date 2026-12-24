import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createWeatherProvider } from '../../src/adapters/weather-http.js';
import { startHttpServer } from '../http-server.js';

type Server = Awaited<ReturnType<typeof startHttpServer>>;

const forecast = [
  {
    prediccion: {
      dia: [
        {
          fecha: '2026-12-24T00:00:00',
          probPrecipitacion: [{ value: 20 }, { value: 70 }],
          temperatura: { maxima: 15, minima: 9 },
        },
      ],
    },
  },
];

let inside: Server;
let aemet: Server;
let link: string;
let linkStatus: number;
beforeEach(async () => {
  linkStatus = 200;
  inside = await startHttpServer(() => ({ status: 200, body: forecast }));
  aemet = await startHttpServer(({ url }) =>
    url === '/data' ? { status: linkStatus, body: forecast } : { status: 200, body: { datos: link } },
  );
});
afterEach(() => Promise.all([inside.close(), aemet.close()]));

const read = () => createWeatherProvider({ url: aemet.url, municipality: '15030', apiKey: 'mock' }).forecast();

describe('createWeatherProvider', () => {
  it('follows the link on its own origin', async () => {
    link = `${aemet.url}/data`;
    expect(await read()).toEqual([{ day: '2026-12-24', rain_probability: 70, temp_min_c: 9, temp_max_c: 15 }]);
  });

  it('never calls another address the answer links to', async () => {
    link = `${inside.url}/data`;
    await expect(read()).rejects.toThrow('weather linked to another address');
    expect(inside.seen).toEqual([]);
  });

  it('fails when the data is not there', async () => {
    linkStatus = 404;
    link = `${aemet.url}/data`;
    await expect(read()).rejects.toThrow('404');
  });
});
