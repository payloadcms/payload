import { ValidationError } from 'payload'
import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { hookSpy } from './hookSpy.js'
import { branchesSlug, homepageGlobalSlug } from './shared.js'
import { createTrustedPayload } from './trustedPayload.js'

test.suite('Branch merge global validation source', { config: './config.ts' }, () => {
  test.afterEach(() => {
    hookSpy.mainMergeGlobalOriginalHeroTitles = undefined
  })

  for (const overrideAccess of [false, true]) {
    test(`should validate against the latest main draft with overrideAccess=${overrideAccess}`, async ({
      payload,
    }) => {
      const trusted = createTrustedPayload(payload)
      const branch = 'Global draft source review'

      await trusted.updateGlobal({
        slug: homepageGlobalSlug,
        data: { _status: 'published', heroTitle: 'Main published' },
      })
      await trusted.updateGlobal({
        slug: homepageGlobalSlug,
        draft: true,
        data: { heroTitle: 'Main draft' },
      })
      await trusted.create({ collection: branchesSlug, data: { name: branch } })
      await trusted.updateGlobal({
        slug: homepageGlobalSlug,
        branch,
        data: { _status: 'published', heroTitle: 'Branch published' },
      })

      const globalConfig = payload.globals.config.find(({ slug }) => slug === homepageGlobalSlug)!
      const previousHooks = globalConfig.hooks.beforeChange

      globalConfig.hooks.beforeChange = [
        ...(previousHooks ?? []),
        ({ data, originalDoc, req }) => {
          if (originalDoc.heroTitle === 'Main published') {
            throw new ValidationError(
              {
                errors: [
                  {
                    path: 'heroTitle',
                    message: 'Expected the current main draft as source',
                  },
                ],
                global: homepageGlobalSlug,
                req,
              },
              req.t,
            )
          }

          return data
        },
      ]

      try {
        hookSpy.mainMergeGlobalOriginalHeroTitles = []

        const preview = await trusted.branches.merge({ branch, dryRun: true, overrideAccess })

        expect(preview.canMerge).toBe(true)
        expect(preview.validationErrors).toEqual([])
        expect(hookSpy.mainMergeGlobalOriginalHeroTitles).toEqual(['Main draft', 'Main draft'])

        hookSpy.mainMergeGlobalOriginalHeroTitles = []
        const result = await trusted.branches.merge({ branch, overrideAccess })

        expect(result.merged).toHaveLength(1)
        expect(hookSpy.mainMergeGlobalOriginalHeroTitles.slice(-2)).toEqual([
          'Main draft',
          'Branch published',
        ])
      } finally {
        globalConfig.hooks.beforeChange = previousHooks
      }
    })
  }
})
