import type { Prompt } from '../domain/draft-prompt.js';
import type { Weather } from '../domain/forecast.js';

export interface WeatherDay extends Weather {
  day: string;
}

/** The weather forecast of the coming days. Rejects when the provider fails. */
export interface WeatherProvider {
  forecast(): Promise<WeatherDay[]>;
}

export interface Match {
  id: string;
  competition: string;
  home: string;
  away: string;
  kickoff: string;
}

/** The coming matches. Rejects when the provider fails. */
export interface FixturesProvider {
  matches(): Promise<Match[]>;
}

export interface Completion {
  text: string;
  model: string;
  tokens: number;
}

/** Writes a text from a prompt. Rejects when the provider fails or gives no usable text. */
export interface LlmClient {
  complete(prompt: Prompt): Promise<Completion>;
}
