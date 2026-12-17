import type { CollectionConfig } from 'payload'

import { blocksFieldAccessSlug } from '../../shared.js'

export const BlocksFieldAccess: CollectionConfig = {
  slug: blocksFieldAccessSlug,
  access: {
    create: () => true,
    delete: () => true,
    read: () => true,
    update: () => true,
  },
  fields: [
    {
      name: 'rows',
      type: 'array',
      fields: [
        {
          name: 'children',
          type: 'array',
          fields: [
            {
              name: 'allowCodeChanges',
              type: 'checkbox',
              defaultValue: false,
            },
            {
              name: 'code',
              type: 'text',
              access: { update: ({ siblingData }) => siblingData?.allowCodeChanges === true },
              defaultValue: 'default',
            },
          ],
        },
      ],
    },
    {
      name: 'title',
      type: 'text',
      required: true,
    },
    // Block field with normal blocks - NO access control (should be fully editable)
    {
      type: 'blocks',
      name: 'editableBlocks',
      blocks: [
        {
          slug: 'testBlock',
          fields: [
            {
              name: 'title',
              type: 'text',
            },
            {
              name: 'content',
              type: 'textarea',
            },
          ],
        },
      ],
    },
    {
      name: 'queryRestrictedBlocks',
      type: 'blocks',
      blocks: [
        {
          slug: 'restrictedBlock',
          fields: [
            { name: 'title', type: 'text' },
            { name: 'content', type: 'text', access: { read: () => false } },
          ],
        },
        {
          slug: 'summaryBlock',
          fields: [
            { name: 'details', type: 'group', fields: [{ name: 'summary', type: 'text' }] },
            { name: 'shared', type: 'text' },
          ],
        },
        {
          slug: 'detailedBlock',
          fields: [
            { name: 'details', type: 'group', fields: [{ name: 'title', type: 'text' }] },
            { name: 'shared', type: 'text', access: { read: () => false } },
          ],
        },
      ],
    },
    { name: 'queryRestrictedBlockRefs', type: 'blocks', blocks: ['titleblock'] },
    {
      name: 'parentRestrictedBlockRefs',
      type: 'blocks',
      blocks: ['titleblock'],
      access: { read: () => false },
    },
    // Block field with normal blocks - WITH access control (should be read-only)
    {
      type: 'blocks',
      name: 'readOnlyBlocks',
      access: {
        read: () => true,
        create: () => false,
        update: () => false,
      },
      blocks: [
        {
          slug: 'testBlock2',
          fields: [
            {
              name: 'title',
              type: 'text',
            },
            {
              name: 'content',
              type: 'textarea',
            },
          ],
        },
      ],
    },
    // Block field with block references - NO access control (should be fully editable)
    {
      type: 'blocks',
      name: 'editableBlockRefs',
      blocks: ['titleblock'],
    },
    // Block field with block references - WITH access control (should be read-only)
    {
      type: 'blocks',
      name: 'readOnlyBlockRefs',
      access: {
        read: () => true,
        create: () => false,
        update: () => false,
      },
      blocks: ['titleblock'],
    },
    // Test tab with read-only blocks fields
    {
      type: 'tabs',
      tabs: [
        {
          label: 'Tab Read-Only Test',
          name: 'tabReadOnlyTest',
          fields: [
            // Block field with normal blocks - WITH access control (should be read-only) - IN TAB
            {
              type: 'blocks',
              name: 'tabReadOnlyBlocks',
              access: {
                read: () => true,
                create: () => false,
                update: () => false,
              },
              blocks: [
                {
                  slug: 'testBlock3',
                  fields: [
                    {
                      name: 'title',
                      type: 'text',
                    },
                    {
                      name: 'content',
                      type: 'textarea',
                    },
                  ],
                },
              ],
            },
            // Block field with block references - WITH access control (should be read-only) - IN TAB
            {
              type: 'blocks',
              name: 'tabReadOnlyBlockRefs',
              access: {
                read: () => true,
                create: () => false,
                update: () => false,
              },
              blocks: ['titleblock'],
            },
          ],
        },
      ],
    },
    {
      name: 'blockTypeRows',
      type: 'blocks',
      blocks: [
        {
          slug: 'lockedValueBlock',
          fields: [{ name: 'value', type: 'text', access: { update: () => false } }],
        },
        {
          slug: 'openValueBlock',
          fields: [{ name: 'value', type: 'text' }],
        },
      ],
    },
    {
      name: 'arrayRowsWithBlockType',
      type: 'array',
      fields: [
        { name: 'blockType', type: 'text' },
        { name: 'value', type: 'text', access: { update: () => false } },
      ],
    },
  ],
  versions: { drafts: true },
}
