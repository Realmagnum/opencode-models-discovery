import type { ModelEnricher, ModelEnrichmentResult } from '../../core/model-enrichment'

function hasUsableNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function firstUsableNumber(...values: unknown[]): number | undefined {
  return values.find(hasUsableNumber)
}

function firstBoolean(...values: unknown[]): boolean | undefined {
  return values.find((value): value is boolean => typeof value === 'boolean')
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function firstNonEmptyString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === 'string' && value.trim().length > 0) return value.trim()
  }
  return undefined
}

function getModalities(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined

  const supportedModalities = new Set(['text', 'audio', 'image', 'video', 'pdf'])
  const modalities = [...new Set(value
    .filter((modality): modality is string => typeof modality === 'string')
    .map((modality) => modality.trim().toLowerCase())
    .map((modality) => modality === 'speech' ? 'audio' : modality)
    .filter((modality) => supportedModalities.has(modality)))]
  return modalities.length > 0 ? modalities : undefined
}

/**
 * Reads the limits and capabilities an OpenAI-compatible gateway advertises
 * inline in its own model-list entries, without any extra request.
 *
 * Recognized shapes:
 * - `context_length` / `max_context_length` / `limit.context`
 * - `max_completion_tokens` / `max_output_tokens` / `limit.output`
 * - `max_input_tokens` / `limit.input` (kept only when it does not exceed the context window)
 * - `name` / `display_name`
 * - `tool_call` / `supports_tools` / `capabilities.tools`
 * - `reasoning` / `supports_reasoning` / `capabilities.reasoning`
 * - `attachment` / `supports_vision` / `capabilities.vision`
 * - `modalities.input|output` or `architecture.input_modalities|output_modalities`
 *
 * Models that advertise nothing keep the plugin defaults, exactly like a
 * provider with no `modelInfoFormat`.
 */
export function createOpenAICompatibleEnricher(_data: unknown): ModelEnricher {
  return {
    enrich(model) {
      const limitBlock = record(model.limit)
      const capabilities = record(model.capabilities)
      const architecture = record(model.architecture)

      const context = firstUsableNumber(model.context_length, model.max_context_length, limitBlock?.context)
      const explicitOutput = firstUsableNumber(model.max_completion_tokens, model.max_output_tokens, limitBlock?.output)
      const reportedInput = firstUsableNumber(model.max_input_tokens, limitBlock?.input)
      // OpenCode budgets with limit.context only; an input window larger than the
      // context window is contradictory provider data, so it is not propagated.
      const input = reportedInput !== undefined && context !== undefined && reportedInput <= context
        ? reportedInput
        : undefined

      const result: {
        -readonly [K in keyof ModelEnrichmentResult]: ModelEnrichmentResult[K]
      } = {}

      if (context !== undefined) {
        result.limit = {
          context,
          ...(explicitOutput !== undefined ? { output: explicitOutput } : {}),
          ...(input !== undefined ? { input } : {}),
        }
      }

      const name = firstNonEmptyString(model.name, model.display_name)
      if (name) result.metadataName = name

      const toolCall = firstBoolean(model.tool_call, model.supports_tools, capabilities?.tools)
      if (toolCall !== undefined) result.toolCall = toolCall

      const reasoning = firstBoolean(model.reasoning, model.supports_reasoning, capabilities?.reasoning)
      if (reasoning !== undefined) result.reasoning = reasoning

      const attachment = firstBoolean(model.attachment, model.supports_vision, capabilities?.vision)
      if (attachment !== undefined) result.attachment = attachment

      const modalitiesBlock = record(model.modalities)
      const inputModalities = getModalities(modalitiesBlock?.input)
        ?? getModalities(architecture?.input_modalities)
      const outputModalities = getModalities(modalitiesBlock?.output)
        ?? getModalities(architecture?.output_modalities)
      if (inputModalities || outputModalities) {
        result.modalities = {
          ...(inputModalities ? { input: inputModalities } : {}),
          ...(outputModalities ? { output: outputModalities } : {}),
        }
      }

      return result
    },
  }
}
