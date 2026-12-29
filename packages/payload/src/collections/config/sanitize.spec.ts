import type { CollectionConfig } from './types.js'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { canAccessAdmin } from '../../utilities/canAccessAdmin.js'
import { isInheritedReadVersionsAccess } from '../../versions/isInheritedReadVersionsAccess.js'
import { sanitizeCollection, warnOnInvalidCustomViews } from './sanitize.js'

describe('baseAccess', () => {
  it('should preserve inherited readVersions access through the base access wrapper', () => {
    const config = {
      collections: [],
      globals: [],
    } as any
    const collection: CollectionConfig = {
      slug: 'posts',
      fields: [],
      versions: true,
    }

    const result = sanitizeCollection(config, collection)

    expect(isInheritedReadVersionsAccess(result.access.readVersions)).toBe(true)
  })

  it('should combine base and collection access constraints', async () => {
    const baseConstraint = {
      tenant: {
        equals: 'tenant-1',
      },
    }
    const collectionConstraint = {
      status: {
        equals: 'published',
      },
    }
    const baseAccess = vi.fn(() => baseConstraint)
    const collectionAccess = vi.fn(() => collectionConstraint)
    const config = {
      baseAccess: {
        collections: {
          read: baseAccess,
        },
      },
      collections: [],
      globals: [],
    } as any
    const collection: CollectionConfig = {
      slug: 'posts',
      access: {
        read: collectionAccess,
      },
      fields: [],
    }
    const req = {
      payload: {
        config,
      },
    } as any

    const result = sanitizeCollection(config, collection)
    const accessResult = await result.access.read({ req, slug: 'posts' })

    expect(accessResult).toEqual({
      and: [baseConstraint, collectionConstraint],
    })
    expect(baseAccess).toHaveBeenCalledWith({
      data: undefined,
      id: undefined,
      isReadingStaticFile: undefined,
      req,
      slug: 'posts',
    })
    expect(collectionAccess).toHaveBeenCalledWith({
      data: undefined,
      id: undefined,
      isReadingStaticFile: undefined,
      req,
      slug: 'posts',
    })
  })

  it('should inherit the effective read constraint for readVersions', async () => {
    const config = {
      baseAccess: {
        collections: {
          read: () => ({
            tenant: {
              equals: 'tenant-1',
            },
          }),
        },
      },
      collections: [],
      globals: [],
    } as any
    const collection: CollectionConfig = {
      slug: 'posts',
      access: {
        read: () => true,
      },
      fields: [],
      versions: true,
    }
    const req = {
      payload: {
        config,
      },
    } as any

    const result = sanitizeCollection(config, collection)

    await expect(result.access.readVersions({ req, slug: 'posts' })).resolves.toEqual({
      'version.tenant': {
        equals: 'tenant-1',
      },
    })
  })

  it('should not run collection access when base access denies the operation', async () => {
    const collectionAccess = vi.fn(() => true)
    const config = {
      baseAccess: {
        collections: {
          update: () => false,
        },
      },
      collections: [],
      globals: [],
    } as any
    const collection: CollectionConfig = {
      slug: 'posts',
      access: {
        update: collectionAccess,
      },
      fields: [],
    }
    const req = {
      payload: {
        config,
      },
    } as any

    const result = sanitizeCollection(config, collection)
    const accessResult = await result.access.update({ req, slug: 'posts' })

    expect(accessResult).toBe(false)
    expect(collectionAccess).not.toHaveBeenCalled()
  })

  it('should only apply the base function for the matching operation', async () => {
    const baseReadAccess = vi.fn(() => false)
    const collectionUpdateAccess = vi.fn(() => true)
    const config = {
      baseAccess: {
        collections: {
          read: baseReadAccess,
        },
      },
      collections: [],
      globals: [],
    } as any
    const collection: CollectionConfig = {
      slug: 'posts',
      access: {
        update: collectionUpdateAccess,
      },
      fields: [],
    }
    const req = {
      payload: {
        config,
      },
    } as any

    const result = sanitizeCollection(config, collection)

    expect(await result.access.update({ req, slug: 'posts' })).toBe(true)
    expect(collectionUpdateAccess).toHaveBeenCalledOnce()
    expect(baseReadAccess).not.toHaveBeenCalled()
  })

  it('should fail closed when base access returns undefined', async () => {
    const collectionAccess = vi.fn(() => true)
    const config = {
      baseAccess: {
        collections: {
          read: (() => undefined) as any,
        },
      },
      collections: [],
      globals: [],
    } as any
    const collection: CollectionConfig = {
      slug: 'posts',
      access: {
        read: collectionAccess,
      },
      fields: [],
    }
    const req = {
      payload: {
        config,
      },
    } as any

    const result = sanitizeCollection(config, collection)

    expect(await result.access.read({ req, slug: 'posts' })).toBe(false)
    expect(collectionAccess).not.toHaveBeenCalled()
  })

  it('should fail closed when collection access returns undefined', async () => {
    const config = {
      baseAccess: {
        collections: {
          read: () => true,
        },
      },
      collections: [],
      globals: [],
    } as any
    const collection: CollectionConfig = {
      slug: 'posts',
      access: {
        read: (() => undefined) as any,
      },
      fields: [],
    }
    const req = {
      payload: {
        config,
      },
    } as any

    const result = sanitizeCollection(config, collection)

    expect(await result.access.read({ req, slug: 'posts' })).toBe(false)
  })

  it('should combine base and collection admin access', async () => {
    const adminAccess = vi.fn(() => true)
    const baseAccess = vi.fn(() => true)
    const config = {
      baseAccess: {
        collections: {
          admin: baseAccess,
        },
      },
      collections: [],
      globals: [],
    } as any
    const collection: CollectionConfig = {
      slug: 'users',
      access: {
        admin: adminAccess,
      },
      auth: true,
      fields: [],
    }
    const req = {
      payload: {
        config,
      },
    } as any

    const result = sanitizeCollection(config, collection)

    expect(await result.access.admin({ req, slug: 'users' })).toBe(true)
    expect(baseAccess).toHaveBeenCalledWith({ req, slug: 'users' })
    expect(adminAccess).toHaveBeenCalledWith({ req, slug: 'users' })
  })

  it('should deny admin access before collection admin access runs', async () => {
    const adminAccess = vi.fn(() => true)
    const baseAccess = vi.fn(() => false)
    const config = {
      admin: {
        user: 'users',
      },
      baseAccess: {
        collections: {
          admin: baseAccess,
        },
      },
      collections: [],
      globals: [],
    } as any
    const collection: CollectionConfig = {
      slug: 'users',
      access: {
        admin: adminAccess,
      },
      auth: true,
      fields: [],
    }
    const sanitizedCollection = sanitizeCollection(config, collection)
    const req = {
      payload: {
        collections: {
          users: {
            config: sanitizedCollection,
          },
        },
        config,
      },
      user: {
        collection: 'users',
        id: 'user-1',
      },
    } as any

    await expect(canAccessAdmin({ req })).rejects.toThrow()
    expect(baseAccess).toHaveBeenCalledWith({ req, slug: 'users' })
    expect(adminAccess).not.toHaveBeenCalled()
  })

  it('should not grant admin access to a different auth collection', async () => {
    const config = {
      admin: {
        user: 'users',
      },
      baseAccess: {
        collections: {
          admin: () => true,
        },
      },
      collections: [],
      globals: [],
    } as any
    const collection: CollectionConfig = {
      slug: 'customers',
      auth: true,
      fields: [],
    }
    const req = {
      payload: {
        config,
      },
      user: {
        collection: 'customers',
        id: 'customer-1',
      },
    } as any

    const result = sanitizeCollection(config, collection)

    expect(await result.access.admin({ req, slug: 'customers' })).toBe(false)
  })

  it('should reject query constraints for collection admin operations', async () => {
    const config = {
      baseAccess: {
        collections: {
          admin: () => ({
            role: {
              equals: 'admin',
            },
          }),
        },
      },
      collections: [],
      globals: [],
    } as any
    const collection: CollectionConfig = {
      slug: 'users',
      auth: true,
      fields: [],
    }
    const req = {
      payload: {
        config,
      },
    } as any

    const result = sanitizeCollection(config, collection)

    await expect(result.access.admin({ req, slug: 'users' })).rejects.toThrow(
      'baseAccess must return a boolean for collection admin operations.',
    )
  })

  it('should reject query constraints for collection create operations', async () => {
    const config = {
      baseAccess: {
        collections: {
          create: () => ({
            tenant: {
              equals: 'tenant-1',
            },
          }),
        },
      },
      collections: [],
      globals: [],
    } as any
    const collection: CollectionConfig = {
      slug: 'posts',
      fields: [],
    }
    const req = {
      payload: {
        config,
      },
    } as any

    const result = sanitizeCollection(config, collection)

    await expect(result.access.create({ req, slug: 'posts' })).rejects.toThrow(
      'baseAccess must return a boolean for collection create operations.',
    )
  })
})

describe('warnOnInvalidCustomViews', () => {
  let warnSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    warnSpy.mockRestore()
  })

  it('should warn when a custom view is missing path', () => {
    const collection: CollectionConfig = {
      slug: 'my-collection',
      fields: [],
      admin: {
        components: {
          views: {
            grid: {
              Component: '/components/GridView/index.js#GridView',
            } as any,
          },
        },
      },
    }

    warnOnInvalidCustomViews(collection)

    expect(warnSpy).toHaveBeenCalledOnce()
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('"grid"'))
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('"my-collection"'))
  })

  it('should not warn when a custom view has a path', () => {
    const collection: CollectionConfig = {
      slug: 'my-collection',
      fields: [],
      admin: {
        components: {
          views: {
            grid: {
              Component: '/components/GridView/index.js#GridView',
              path: '/grid',
            },
          },
        },
      },
    }

    warnOnInvalidCustomViews(collection)

    expect(warnSpy).not.toHaveBeenCalled()
  })

  it('should not warn for built-in "edit" or "list" keys even without path', () => {
    const collection: CollectionConfig = {
      slug: 'my-collection',
      fields: [],
      admin: {
        components: {
          views: {
            edit: { default: { Component: '/components/Edit/index.js#Edit' } },
            list: { Component: '/components/List/index.js#List' },
          },
        },
      },
    }

    warnOnInvalidCustomViews(collection)

    expect(warnSpy).not.toHaveBeenCalled()
  })

  it('should warn for each custom view missing path independently', () => {
    const collection: CollectionConfig = {
      slug: 'my-collection',
      fields: [],
      admin: {
        components: {
          views: {
            grid: { Component: '/components/GridView/index.js#GridView' } as any,
            map: { Component: '/components/MapView/index.js#MapView' } as any,
          },
        },
      },
    }

    warnOnInvalidCustomViews(collection)

    expect(warnSpy).toHaveBeenCalledTimes(2)
  })

  it('should warn when a custom view has a path but is missing Component', () => {
    const collection: CollectionConfig = {
      slug: 'my-collection',
      fields: [],
      admin: {
        components: {
          views: {
            grid: {
              path: '/grid',
            } as any,
          },
        },
      },
    }

    warnOnInvalidCustomViews(collection)

    expect(warnSpy).toHaveBeenCalledOnce()
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('"grid"'))
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('"my-collection"'))
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('"Component"'))
  })

  it('should not warn when views is undefined', () => {
    const collection: CollectionConfig = {
      slug: 'my-collection',
      fields: [],
    }

    warnOnInvalidCustomViews(collection)

    expect(warnSpy).not.toHaveBeenCalled()
  })
})

describe('versions.drafts.localizeStatus', () => {
  const localizedConfig = {
    collections: [],
    globals: [],
    localization: {
      defaultLocale: 'en',
      locales: ['en', 'zh'],
    },
  } as any

  it('auto-enables localizeStatus when localization and localized fields exist', () => {
    const result = sanitizeCollection(localizedConfig, {
      slug: 'posts',
      fields: [{ name: 'title', type: 'text', localized: true }],
      versions: { drafts: true },
    })

    expect(result.versions && result.versions.drafts && result.versions.drafts.localizeStatus).toBe(
      true,
    )
    const statusField = result.flattenedFields.find((f) => f.name === '_status')
    expect(statusField && 'localized' in statusField ? statusField.localized : undefined).toBe(true)
  })

  it('preserves explicit localizeStatus: false even with localized fields and localization', () => {
    const result = sanitizeCollection(localizedConfig, {
      slug: 'posts',
      fields: [{ name: 'title', type: 'text', localized: true }],
      versions: { drafts: { localizeStatus: false } },
    })

    expect(result.versions && result.versions.drafts && result.versions.drafts.localizeStatus).toBe(
      false,
    )
    const statusField = result.flattenedFields.find((f) => f.name === '_status')
    expect(statusField && 'localized' in statusField ? statusField.localized : undefined).toBe(
      false,
    )
  })

  it('forces localizeStatus to false when localization is not configured', () => {
    const result = sanitizeCollection({ collections: [], globals: [] } as any, {
      slug: 'posts',
      fields: [{ name: 'title', type: 'text', localized: true }],
      versions: { drafts: { localizeStatus: true } },
    })

    expect(result.versions && result.versions.drafts && result.versions.drafts.localizeStatus).toBe(
      false,
    )
  })

  it('does not mutate a shared drafts object across collections', () => {
    const sharedDrafts = { autosave: true }

    const nonLocalizedResult = sanitizeCollection(localizedConfig, {
      slug: 'non-localized',
      fields: [{ name: 'title', type: 'text' }],
      versions: { drafts: sharedDrafts },
    })

    const localizedResult = sanitizeCollection(localizedConfig, {
      slug: 'localized',
      fields: [{ name: 'title', type: 'text', localized: true }],
      versions: { drafts: sharedDrafts },
    })

    expect(sharedDrafts).toEqual({ autosave: true })
    expect(
      nonLocalizedResult.versions &&
        nonLocalizedResult.versions.drafts &&
        nonLocalizedResult.versions.drafts.localizeStatus,
    ).toBe(false)
    expect(
      localizedResult.versions &&
        localizedResult.versions.drafts &&
        localizedResult.versions.drafts.localizeStatus,
    ).toBe(true)
  })

  it('does not mutate a shared versions object across collections', () => {
    const sharedVersions = { drafts: { autosave: true } }

    const nonLocalizedResult = sanitizeCollection(localizedConfig, {
      slug: 'non-localized-shared-versions',
      fields: [{ name: 'title', type: 'text' }],
      versions: sharedVersions,
    })

    const localizedResult = sanitizeCollection(localizedConfig, {
      slug: 'localized-shared-versions',
      fields: [{ name: 'title', type: 'text', localized: true }],
      versions: sharedVersions,
    })

    expect(sharedVersions).toEqual({ drafts: { autosave: true } })
    expect(
      nonLocalizedResult.versions &&
        nonLocalizedResult.versions.drafts &&
        nonLocalizedResult.versions.drafts.localizeStatus,
    ).toBe(false)
    expect(
      localizedResult.versions &&
        localizedResult.versions.drafts &&
        localizedResult.versions.drafts.localizeStatus,
    ).toBe(true)
  })
})
