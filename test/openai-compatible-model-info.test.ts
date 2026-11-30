import { describe, expect, it } from 'vitest'
import { createOpenAICompatibleEnricher } from '../src/utils/model-info/openai-compatible'

const enricher = createOpenAICompatibleEnricher(null)
const context = { filterNonChat: true }

describe('OpenAI-compatible inline model info enricher', () => {
  it('reads CLIProxyAPI-style advertised limits', () => {
    const result = enricher.enrich({
      id: 'opencode-go/deepseek-v4.1-flash',
      context_length: 1_048_576,
      max_context_length: 1_048_576,
      max_completion_tokens: 384_000,
      object: 'model',
      owned_by: 'opencode-go',
    }, context)

    expect(result).toEqual({ limit: { context: 1_048_576, output: 384_000 } })
  })

  it('reads a nested limit object plus capabilities', () => {
    const result = enricher.enrich({
      id: 'kimi-k2.6',
      type: 'chat',
      limit: { context: 262_144, context_model: 262_144, output: 235_929 },
      capabilities: { vision: true, tools: true, reasoning: true, streaming: true },
      attachment: true,
      tool_call: true,
      reasoning: true,
    }, context)

    expect(result).toEqual({
      limit: { context: 262_144, output: 235_929 },
      toolCall: true,
      reasoning: true,
      attachment: true,
    })
  })

  it('drops an input window larger than the context window', () => {
    const inconsistent = enricher.enrich({
      id: 'gpt-6.2-astra',
      context_length: 272_000,
      max_completion_tokens: 128_000,
      max_input_tokens: 922_000,
    }, context)
    expect(inconsistent.limit).toEqual({ context: 272_000, output: 128_000 })

    const consistent = enricher.enrich({
      id: 'gpt-6.2-astra',
      context_length: 272_000,
      max_input_tokens: 200_000,
    }, context)
    expect(consistent.limit).toEqual({ context: 272_000, input: 200_000 })
  })

  it('reads names and modalities without a second request', () => {
    const result = enricher.enrich({
      id: 'some/model',
      name: 'Some Model',
      context_length: 128_000,
      modalities: { input: ['TEXT', 'SPEECH', 'unsupported'], output: ['TEXT'] },
    }, context)

    expect(result).toEqual({
      metadataName: 'Some Model',
      limit: { context: 128_000 },
      modalities: { input: ['text', 'audio'], output: ['text'] },
    })
  })

  it('leaves models without advertised metadata unset', () => {
    expect(enricher.enrich({ id: 'flash-pool' }, context)).toEqual({})
    expect(enricher.enrich({ id: 'bad', context_length: 0, max_completion_tokens: -1 }, context)).toEqual({})
  })
})
