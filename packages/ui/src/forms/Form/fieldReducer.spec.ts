import type { FormState } from 'payload'

import { describe, expect, it } from 'vitest'

import { fieldReducer } from './fieldReducer.js'

describe('fieldReducer', () => {
  describe('ADD_SERVER_ERRORS', () => {
    it('should not add a nested error to a sibling field whose name is a prefix', () => {
      const state: FormState = {
        seo: { errorPaths: [] },
        seoExtra: { errorPaths: [] },
      }

      const next = fieldReducer(state, {
        type: 'ADD_SERVER_ERRORS',
        errors: [{ message: 'Required', path: 'seoExtra.title' }],
      })

      expect(next.seoExtra.errorPaths).toEqual(['seoExtra.title'])
      expect(next.seo.errorPaths).toEqual([])
    })

    it('should add a nested error to the field that contains it', () => {
      const state: FormState = {
        group: { errorPaths: [] },
      }

      const next = fieldReducer(state, {
        type: 'ADD_SERVER_ERRORS',
        errors: [{ message: 'Required', path: 'group.title' }],
      })

      expect(next.group.errorPaths).toEqual(['group.title'])
    })

    it('should add a deeply nested error to every field that contains it', () => {
      const state: FormState = {
        group: { errorPaths: [] },
        'group.subgroup': { errorPaths: [] },
      }

      const next = fieldReducer(state, {
        type: 'ADD_SERVER_ERRORS',
        errors: [{ message: 'Required', path: 'group.subgroup.title' }],
      })

      expect(next.group.errorPaths).toEqual(['group.subgroup.title'])
      expect(next['group.subgroup'].errorPaths).toEqual(['group.subgroup.title'])
    })
  })
})
