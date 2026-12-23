# bp-intel

The forecasts and the text drafts of Bar Praza.

## Forecast

- `POST /internal/jobs/weather-sync` stores the weather of the coming days.
- `POST /internal/jobs/forecast` stores the prep list of tomorrow, publishes `forecast.updated` and drafts the matches of the followed teams in the agenda. The scheduler runs both at night with a `jobs.run` service token.
- `GET` and `PUT /api/v1/fixture-feeds` read and replace the followed teams.

The units of a dish are its average on that weekday over the last 8 weeks, 15% less when rain is likely and 30% more with a followed match. Without weather or fixtures the forecast is still made and says so.

## Menu text drafts

- `POST /api/v1/ai/drafts` drafts a description, a translation, a caption or a prep note.
- `POST /api/v1/ai/drafts/{id}/accept` writes an accepted description or translation to the menu.

Nothing is published before it is accepted. Only the name and the description of the dish are sent to the provider, as data. `CLAUDE_DAILY_TOKENS` limits the tokens of 24 hours. When the provider fails the text is written by hand.

## Providers

Weather, fixtures and the text provider are mocks in Part 1 (`PROVIDER_*=mock`, WireMock in bp-platform). A real one needs its key.

## Run the checks

```sh
pnpm install
pnpm lint && pnpm typecheck && pnpm format:check && pnpm test:ci
```

The contract is `openapi/intel.yaml` in `@barpraza/contracts`.
