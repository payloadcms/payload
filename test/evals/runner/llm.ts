import { generateText, Output } from 'ai'

import type { CodegenRunner } from './types.js'

import { DEFAULT_RUNNER_MODEL } from '../models.js'
import { ModifiedConfigSchema } from '../schemas.js'
import { SYSTEM_PROMPTS } from './systemPrompts.js'

export const llmRunner: CodegenRunner = {
  async run(instruction, starterConfig, options) {
    const { model = DEFAULT_RUNNER_MODEL, systemPromptKey = 'codegenWithSkill' } = options
    const instructions =
      systemPromptKey === 'codegenNoSkill'
        ? SYSTEM_PROMPTS.codegenNoSkill
        : SYSTEM_PROMPTS.codegenWithSkill

    const { output, usage } = await generateText({
      instructions,
      model,
      output: Output.object({ schema: ModifiedConfigSchema }),
      prompt: `Task: ${instruction}

Starter payload.config.ts:
${starterConfig}`,
    })

    return {
      ...output,
      usage: {
        cachedInputTokens: usage.inputTokenDetails.cacheReadTokens ?? 0,
        inputTokens: usage.inputTokens ?? 0,
        outputTokens: usage.outputTokens ?? 0,
        totalTokens: usage.totalTokens ?? 0,
      },
    }
  },
}
