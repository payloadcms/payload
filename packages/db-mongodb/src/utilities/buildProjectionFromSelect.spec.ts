import type { Field, FlattenedBlock, SanitizedConfig } from 'payload'

import { Types } from 'mongoose'
import { flattenAllFields } from 'payload'
import { describe, expect, it } from 'vitest'

import type { MongooseAdapter } from '../index.js'

import { buildProjectionFromSelect } from './buildProjectionFromSelect.js'
import { transform } from './transform.js'

const cardBlockFields: Field[] = [
  { name: 'id', type: 'text' },
  { name: 'blockName', type: 'text' },
  { name: 'title', type: 'text' },
  { name: 'subtitle', type: 'text' },
]

const referencedCardBlock: FlattenedBlock = {
  slug: 'ref-card',
  fields: cardBlockFields,
  flattenedFields: flattenAllFields({ fields: cardBlockFields }),
}

const createMockAdapter = ({
  localeCodes,
}: {
  localeCodes?: string[]
} = {}): MongooseAdapter => {
  const config = {
    blocks: [referencedCardBlock],
    localization: localeCodes ? { defaultLocale: localeCodes[0]!, localeCodes } : false,
  } as unknown as SanitizedConfig

  // Only `payload.config` and `payload.blocks` are accessed by `buildProjectionFromSelect` and `transform`.
  return {
    allowAdditionalKeys: false,
    payload: {
      blocks: {
        [referencedCardBlock.slug]: referencedCardBlock,
      },
      config,
    },
  } as unknown as MongooseAdapter
}

const applyProjection = (
  doc: Record<string, unknown>,
  projection: Record<string, true>,
): Record<string, unknown> => {
  const projectNode = (value: unknown, prefix: string): unknown => {
    if (Array.isArray(value)) {
      return value.map((item) => projectNode(item, prefix))
    }

    if (value && typeof value === 'object' && !(value instanceof Types.ObjectId)) {
      const out: Record<string, unknown> = {}
      for (const [key, child] of Object.entries(value)) {
        const path = prefix ? `${prefix}.${key}` : key
        if (projection[path]) {
          out[key] = child
        } else if (Object.keys(projection).some((p) => p.startsWith(`${path}.`))) {
          out[key] = projectNode(child, path)
        }
      }
      return out
    }

    return value
  }

  return projectNode(doc, '') as Record<string, unknown>
}

describe('buildProjectionFromSelect', () => {
  const nestedBlockFields: Field[] = [
    {
      name: 'layout',
      type: 'blocks',
      blocks: [
        {
          slug: 'section',
          fields: [
            { name: 'id', type: 'text' },
            { name: 'blockName', type: 'text' },
            {
              name: 'cards',
              type: 'blocks',
              blocks: [{ slug: 'card', fields: cardBlockFields }],
            },
            {
              name: 'wrapper',
              type: 'group',
              fields: [
                {
                  name: 'cards',
                  type: 'blocks',
                  blocks: [{ slug: 'card', fields: cardBlockFields }],
                },
              ],
            },
          ],
        },
      ],
    },
    {
      name: 'cards',
      type: 'blocks',
      blocks: [{ slug: 'card', fields: cardBlockFields }],
    },
    {
      name: 'referencedCards',
      type: 'blocks',
      blockReferences: ['ref-card'],
      blocks: [],
    },
  ]

  const flattenedFields = flattenAllFields({ fields: nestedBlockFields })

  it('includes blockType for nested blocks selected by slug with specific fields', () => {
    const adapter = createMockAdapter()
    const projection = buildProjectionFromSelect({
      adapter,
      fields: flattenedFields,
      select: {
        layout: {
          section: {
            cards: {
              card: {
                title: true,
              },
            },
          },
        },
      },
    })

    expect(projection).toEqual({
      _id: true,
      'layout.blockType': true,
      'layout.cards.blockType': true,
      'layout.cards.id': true,
      'layout.cards.title': true,
      'layout.id': true,
    })
  })

  it('includes blockType for nested blocks selected by slug with true', () => {
    const adapter = createMockAdapter()
    const projection = buildProjectionFromSelect({
      adapter,
      fields: flattenedFields,
      select: {
        layout: {
          section: {
            cards: {
              card: true,
            },
          },
        },
      },
    })

    expect(projection).toMatchObject({
      _id: true,
      'layout.blockType': true,
      'layout.cards.blockType': true,
      'layout.cards.id': true,
      'layout.cards.title': true,
      'layout.cards.subtitle': true,
      'layout.id': true,
    })
  })

  it('includes blockType for nested blocks inside a group inside a block', () => {
    const adapter = createMockAdapter()
    const projection = buildProjectionFromSelect({
      adapter,
      fields: flattenedFields,
      select: {
        layout: {
          section: {
            wrapper: {
              cards: {
                card: {
                  title: true,
                },
              },
            },
          },
        },
      },
    })

    expect(projection).toEqual({
      _id: true,
      'layout.blockType': true,
      'layout.id': true,
      'layout.wrapper.cards.blockType': true,
      'layout.wrapper.cards.id': true,
      'layout.wrapper.cards.title': true,
    })
  })

  it('includes blockType for nested blocks in exclude mode', () => {
    const adapter = createMockAdapter()
    const projection = buildProjectionFromSelect({
      adapter,
      fields: flattenedFields,
      select: {
        layout: {
          section: {
            cards: {
              card: {
                subtitle: false,
              },
            },
          },
        },
      },
    })

    expect(projection).toMatchObject({
      _id: true,
      'layout.blockType': true,
      'layout.cards.blockType': true,
      'layout.cards.id': true,
      'layout.cards.title': true,
    })
    expect(projection).not.toHaveProperty('layout.cards.subtitle')
  })

  it('includes blockType for top-level blocks and referenced blocks selected by slug', () => {
    const adapter = createMockAdapter()
    const projection = buildProjectionFromSelect({
      adapter,
      fields: flattenedFields,
      select: {
        cards: {
          card: {
            title: true,
          },
        },
        referencedCards: {
          'ref-card': {
            title: true,
          },
        },
      },
    })

    expect(projection).toEqual({
      _id: true,
      'cards.blockType': true,
      'cards.id': true,
      'cards.title': true,
      'referencedCards.blockType': true,
      'referencedCards.id': true,
      'referencedCards.title': true,
    })
  })

  it('includes localized blockType paths when outer or inner blocks fields are localized', () => {
    const adapter = createMockAdapter({ localeCodes: ['en', 'de'] })
    const localizedFields = flattenAllFields({
      fields: [
        {
          name: 'outerLocalized',
          type: 'blocks',
          localized: true,
          blocks: [
            {
              slug: 'section',
              fields: [
                { name: 'id', type: 'text' },
                {
                  name: 'cards',
                  type: 'blocks',
                  blocks: [{ slug: 'card', fields: cardBlockFields }],
                },
              ],
            },
          ],
        },
        {
          name: 'innerLocalized',
          type: 'blocks',
          blocks: [
            {
              slug: 'section',
              fields: [
                { name: 'id', type: 'text' },
                {
                  name: 'cards',
                  type: 'blocks',
                  localized: true,
                  blocks: [{ slug: 'card', fields: cardBlockFields }],
                },
              ],
            },
          ],
        },
      ],
    })

    const projection = buildProjectionFromSelect({
      adapter,
      fields: localizedFields,
      select: {
        innerLocalized: {
          section: {
            cards: {
              card: { title: true },
            },
          },
        },
        outerLocalized: {
          section: {
            cards: {
              card: { title: true },
            },
          },
        },
      },
    })

    expect(projection).toEqual({
      _id: true,
      'innerLocalized.blockType': true,
      'innerLocalized.cards.de.blockType': true,
      'innerLocalized.cards.de.id': true,
      'innerLocalized.cards.de.title': true,
      'innerLocalized.cards.en.blockType': true,
      'innerLocalized.cards.en.id': true,
      'innerLocalized.cards.en.title': true,
      'innerLocalized.id': true,
      'outerLocalized.de.blockType': true,
      'outerLocalized.de.cards.blockType': true,
      'outerLocalized.de.cards.id': true,
      'outerLocalized.de.cards.title': true,
      'outerLocalized.de.id': true,
      'outerLocalized.en.blockType': true,
      'outerLocalized.en.cards.blockType': true,
      'outerLocalized.en.cards.id': true,
      'outerLocalized.en.cards.title': true,
      'outerLocalized.en.id': true,
    })
  })

  it('preserves nested and top-level block rows through read transform after projection', () => {
    const adapter = createMockAdapter()
    const projection = buildProjectionFromSelect({
      adapter,
      fields: flattenedFields,
      select: {
        cards: {
          card: {
            title: true,
          },
        },
        layout: {
          section: {
            cards: {
              card: {
                title: true,
              },
            },
          },
        },
      },
    })

    const storedDoc = {
      _id: new Types.ObjectId(),
      cards: [{ id: 'c-top', blockType: 'card', subtitle: 'Ignored', title: 'Top Hello' }],
      layout: [
        {
          id: 's-1',
          blockType: 'section',
          cards: [{ id: 'c-1', blockType: 'card', subtitle: 'Ignored', title: 'Nested Hello' }],
        },
      ],
    }

    const projected = applyProjection(storedDoc, projection!)
    transform({
      adapter,
      data: projected,
      fields: flattenedFields,
      operation: 'read',
    })

    expect(projected.cards).toEqual([{ id: 'c-top', blockType: 'card', title: 'Top Hello' }])
    expect(projected.layout).toEqual([
      {
        id: 's-1',
        blockType: 'section',
        cards: [{ id: 'c-1', blockType: 'card', title: 'Nested Hello' }],
      },
    ])
  })
})
