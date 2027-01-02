import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const componentPaths = ['./component/index.tsx', './componentInline/index.tsx']

function awaitInitialStateSection(path: string): string {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8')
  const start = source.indexOf('awaitInitialState')
  const end = source.indexOf('setInitialState(state)', start)
  expect(start).toBeGreaterThan(-1)
  expect(end).toBeGreaterThan(start)
  return source.slice(start, end)
}

describe('block awaitInitialState history tag', () => {
  it.each(componentPaths)(
    '%s merges the initial-state write into the insertion undo entry',
    (path) => {
      const source = readFileSync(new URL(path, import.meta.url), 'utf8')
      expect(source).toContain('HISTORY_MERGE_TAG')
      expect(awaitInitialStateSection(path)).toContain(
        '[SKIP_DOM_SELECTION_TAG, HISTORY_MERGE_TAG]',
      )
    },
  )
})
