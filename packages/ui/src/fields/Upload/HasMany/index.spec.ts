// @vitest-environment jsdom

import axe from 'axe-core'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { UploadComponentHasMany } from './index.js'

vi.mock('../../../providers/Translation/index.js', () => ({
  useTranslation: () => ({
    t: (key: string) => (key === 'general:move' ? 'Move' : key),
  }),
}))

vi.mock('../RelationshipContent/index.js', () => ({
  RelationshipContent: ({ filename }: { filename?: string }) =>
    React.createElement('div', { 'data-testid': 'relationship-content' }, filename ?? ''),
}))

const reactActEnvironment = globalThis as typeof globalThis & {
  IS_REACT_ACT_ENVIRONMENT: boolean
}

reactActEnvironment.IS_REACT_ACT_ENVIRONMENT = true

describe('UploadComponentHasMany', () => {
  const containers: HTMLElement[] = []
  const roots: ReturnType<typeof createRoot>[] = []

  afterEach(async () => {
    for (const root of roots.splice(0)) {
      await act(async () => {
        root.unmount()
      })
    }

    for (const container of containers.splice(0)) {
      container.remove()
    }
  })

  const renderHasMany = async (
    fileDocs: {
      relationTo: string
      value: {
        filename?: string
        id: string
      }
    }[],
  ) => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    containers.push(container)

    const root = createRoot(container)
    roots.push(root)

    await act(async () => {
      root.render(
        React.createElement(UploadComponentHasMany, {
          fileDocs,
          isSortable: true,
          reloadDoc: vi.fn(async () => undefined),
          serverURL: 'http://localhost:3000',
        }),
      )
    })

    return container
  }

  it('sets accessible aria-label on drag handles for present, absent, and whitespace-only filenames and passes axe aria-command-name', async () => {
    const container = await renderHasMany([
      {
        relationTo: 'media',
        value: {
          id: 'doc-1',
          filename: 'photo.jpg',
        },
      },
      {
        relationTo: 'media',
        value: {
          id: 'doc-2',
        },
      },
      {
        relationTo: 'media',
        value: {
          id: 'doc-3',
          filename: '   ',
        },
      },
    ])

    const dragHandles = Array.from(container.querySelectorAll('.upload--has-many__drag'))

    expect(dragHandles).toHaveLength(3)
    expect(dragHandles[0]?.getAttribute('aria-label')).toBe('Move photo.jpg')
    expect(dragHandles[0]?.getAttribute('role')).toBe('button')
    expect(dragHandles[0]?.getAttribute('tabindex')).toBe('0')

    expect(dragHandles[1]?.getAttribute('aria-label')).toBe('Move')
    expect(dragHandles[2]?.getAttribute('aria-label')).toBe('Move')

    const axeResults = await axe.run(container, {
      runOnly: {
        type: 'rule',
        values: ['aria-command-name'],
      },
    })

    expect(axeResults.violations).toHaveLength(0)
  })
})
