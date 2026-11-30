# Issue review: silent 200 000-token context for every discovered model

**Date:** 2026-12-01
**Reported symptom:** every model of two OpenAI-compatible providers showed
`limit.context = 200000` / `limit.output = 32000`, although the gateway
advertised `1048576` / `384000`.

## Reproduction and evidence

1. Provider truth (CLIProxyAPI at `http://100.64.0.4:8317/v1`):

   ```console
   $ curl -s -H "Authorization: Bearer …" http://100.64.0.4:8317/v1/models | jq '.data[0]'
   { "id": "SS/deepseek/deepseek-v4.1-flash", "context_length": 1048576,
     "max_context_length": 1048576, "max_completion_tokens": 384000, … }
   ```

2. What OpenCode registered (`opencode api GET /api/model`): `context: 200000,
   output: 32000` for all 37 models.
3. Plugin status (`models_discovery_status`): same 200 000/32 000, so the drop
   happens inside the plugin, before the host projection.
4. Provider configuration used:

   ```jsonc
   "modelsDiscovery": { "enabled": true, "modelInfoFormat": "openai-compatible", … }
   ```

## Root causes

**C1 — an unsupported `modelInfoFormat` was dropped without any signal.**
`parseProviderDiscoveryOptions()` filtered the value through
`isModelInfoFormat()`; anything outside the enum became `undefined`. With no
format, `resolveModelInfoEnricher()` returns early (`if (!rawFormat) return`),
so its `Unsupported provider model info format` warning — the only diagnostic
the plugin has — could never fire. The user-visible result was the same as "no
enrichment configured".

**C2 — the plugin had no format for the most common gateway shape.**
Seven inline formats existed (bifrost, vllm, llama-swap, omniroute, openrouter,
lmstudio, ollama), each hard-wired to one vendor's field names. A gateway that
advertises the de-facto OpenAI-compatible extras
(`context_length`, `max_context_length`, `max_completion_tokens`,
`max_output_tokens`) or a nested `limit { context, output }` object had no
format to select. Users therefore either guessed a format name (as happened
here) or pinned limits by hand in `provider.<id>.models`.

**C3 — `DEFAULT_CONTEXT_TOKEN_LIMIT` masked the failure.**
`mapToDiscoveredV2Model()` substitutes 200 000/32 000 whenever the enricher
returns no `limit`. That is a reasonable last resort, but combined with C1 it
turned a configuration error into plausibly-looking data: no error, no
warning, no way to notice the value was fabricated.

## Plan

| # | Change | Files |
|---|--------|-------|
| P1 | Keep the raw `modelInfoFormat` string in V2 options so the resolver can warn instead of silently ignoring it | `src/v2/provider-config.ts` |
| P2 | Surface an unsupported format in `models_discovery_status` next to the provider it belongs to, including the defaults it falls back to | `src/v2/index.ts`, `src/v2/tools.ts` |
| P3 | Add `modelInfoFormat: "openai-compatible"`: read gateway-advertised limits, name, tool/reasoning/vision flags and modalities inline from the `/v1/models` entries, with no second request | `src/utils/model-info/openai-compatible.ts`, `src/utils/model-info/index.ts`, `src/core/enricher-resolver.ts`, `src/types/plugin-config.ts` |
| P4 | Document the new format and the warning behaviour | `README.md`, `docs/configuration.md`, `src/plugin/commands.ts` |
| P5 | Cover both defects with tests | `test/openai-compatible-model-info.test.ts`, `test/core/enricher-resolver.test.ts`, `test/v2/model-mapper.test.ts`, `test/v2/tools.test.ts` |

## Implementation notes

- Recognized limit keys, first match wins: `context_length` →
  `max_context_length` → `limit.context`; `max_completion_tokens` →
  `max_output_tokens` → `limit.output`; `max_input_tokens` → `limit.input`.
- `limit.input` is propagated only when it does not exceed the context window.
  OpenCode budgets with `limit.context` alone, and pairs such as
  `input: 922000, context: 272000` (observed when a foreign catalog supplies the
  input window) are contradictory data, not extra information.
- `limit.output` may exceed the context window in provider payloads; the
  existing `createModelLimits()` still bounds it to the context window.
- Capabilities are read from the first boolean found among
  `tool_call`/`supports_tools`/`capabilities.tools`,
  `reasoning`/`supports_reasoning`/`capabilities.reasoning`, and
  `attachment`/`supports_vision`/`capabilities.vision`.
- Models that advertise nothing still fall back to the plugin defaults; the
  format never guesses a limit from a model name or id.
- No pricing is derived: gateway payloads mix currencies (`input_per_1m` in RUB
  on one endpoint, USD pricing on another), and a wrong cost is worse than none.

## Verification

- `npx tsc --noEmit`, `npx eslint src` — clean (0 errors; 20 pre-existing
  `no-console` warnings).
- `npx vitest run` — 47 files, 379 tests passing.
- Live host, second provider (`NP`, which advertises a nested `limit` object):
  `modelInfoFormat: "openai-compatible"` now reports 46 112/46 112 and
  262 144/235 929 without any hand-written `provider.NP.models` limits.
- Live host, first provider: 1 048 576/384 000, 272 000/128 000, 1 000 000/131 072
  reported by both `models_discovery_status` and
  `opencode api GET /api/model`.

## Follow-ups (not part of this change)

- Providers that advertise no context at all (`flash-pool`, `weekly-free`, the
  llama-swap aliases without `context_length`) keep the defaults; the correct
  fix belongs on the provider side.
- `limit.input` is still produced by the `models.dev` format from a foreign
  catalog; the bounds used by OpenCode make it harmless, but a future change
  could clamp it the way this format does.
