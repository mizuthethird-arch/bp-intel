import { z } from 'zod';
import type { WeatherProvider } from '../ports/providers.js';

const TIMEOUT_MS = 10_000;

const linkSchema = z.object({ datos: z.url() });
const forecastSchema = z
  .array(
    z.object({
      prediccion: z.object({
        dia: z.array(
          z.object({
            fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}/),
            probPrecipitacion: z.array(z.object({ value: z.coerce.number() })).min(1),
            temperatura: z.object({ maxima: z.coerce.number(), minima: z.coerce.number() }),
          }),
        ),
      }),
    }),
  )
  .min(1);

export interface WeatherSettings {
  url: string;
  municipality: string;
  apiKey: string;
}

async function getJson(url: string, headers: Record<string, string> = {}): Promise<unknown> {
  const response = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`weather answered ${String(response.status)}`);
  return response.json();
}

/** Reads the daily forecast of a municipality from AEMET: the first answer links to the data, on the same origin. */
export function createWeatherProvider({ url, municipality, apiKey }: WeatherSettings): WeatherProvider {
  return {
    async forecast() {
      const path = `/opendata/api/prediccion/especifica/municipio/diaria/${municipality}`;
      const { datos } = linkSchema.parse(await getJson(url + path, { api_key: apiKey }));
      if (new URL(datos).origin !== new URL(url).origin) throw new Error('weather linked to another address');
      const [municipalityForecast] = forecastSchema.parse(await getJson(datos));
      return (municipalityForecast?.prediccion.dia ?? []).map((day) => ({
        day: day.fecha.slice(0, 10),
        rain_probability: Math.max(...day.probPrecipitacion.map((period) => period.value)),
        temp_min_c: day.temperatura.minima,
        temp_max_c: day.temperatura.maxima,
      }));
    },
  };
}
