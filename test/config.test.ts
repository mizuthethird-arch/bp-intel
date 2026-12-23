import { describe, expect, it } from 'vitest';
import { loadIntelConfig } from '../src/config.js';

const base = {
  SERVICE_NAME: 'bp-intel',
  DB_HOST: 'mysql',
  DB_NAME: 'intel',
  DB_USER: 'intel',
  DB_PASSWORD: 'secret',
  RABBITMQ_URL: 'amqp://intel:intel@rabbitmq:5672/bp',
  IDENTITY_URL: 'http://identity:3000',
  SERVICE_CLIENT_SECRET: 'secret',
  VALKEY_URL: 'redis://valkey:6379',
  JWKS_URL: 'http://identity:3000/.well-known/jwks.json',
  JWT_ISSUER: 'https://identity.barpraza.test',
  CSRF_ALLOWED_ORIGINS: 'https://bp.localhost, https://admin.localhost',
  WEATHER_URL: 'http://wiremock:8080/weather',
  FIXTURES_URL: 'http://wiremock:8080/fixtures',
  CLAUDE_API_URL: 'http://wiremock:8080/claude-api',
  CATALOG_URL: 'http://catalog:3000',
  CONTENT_URL: 'http://content:3000',
  REPORTS_URL: 'http://reports:3000',
  INVENTORY_URL: 'http://inventory:3000',
  OPS_URL: 'http://ops:3000',
};

describe('loadIntelConfig', () => {
  it('uses the mocks by default and splits the allowed origins', () => {
    expect(loadIntelConfig(base)).toMatchObject({
      PROVIDER_WEATHER: 'mock',
      PROVIDER_FIXTURES: 'mock',
      PROVIDER_CLAUDE_API: 'mock',
      CLAUDE_DAILY_TOKENS: 100_000,
      CSRF_ALLOWED_ORIGINS: ['https://bp.localhost', 'https://admin.localhost'],
    });
  });

  it.each(['WEATHER_URL', 'CATALOG_URL', 'SERVICE_CLIENT_SECRET', 'JWKS_URL'])('refuses a missing %s', (name) => {
    expect(() => loadIntelConfig({ ...base, [name]: '' })).toThrow();
  });

  it('needs a key for a real provider', () => {
    expect(() => loadIntelConfig({ ...base, PROVIDER_WEATHER: 'real' })).toThrow('WEATHER_API_KEY');
    expect(() => loadIntelConfig({ ...base, PROVIDER_CLAUDE_API: 'real' })).toThrow('CLAUDE_API_KEY');
    const real = { ...base, PROVIDER_CLAUDE_API: 'real', CLAUDE_API_KEY: 'test-value' };
    expect(loadIntelConfig(real).PROVIDER_CLAUDE_API).toBe('real');
  });

  it('refuses a daily limit that is not a positive number', () => {
    expect(() => loadIntelConfig({ ...base, CLAUDE_DAILY_TOKENS: '0' })).toThrow();
  });
});
