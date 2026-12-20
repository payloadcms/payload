// @vitest-environment jsdom
import axe from 'axe-core'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { UploadComponentHasMany } from './index.js'

vi.mock('../../../providers/Translation/index.js', () => ({
  useTranslation: () => ({
    i18n: { language: 'en' },
    t: (key: string) => (key === 'general:dragToReorder' ? 'Drag to reorder' : key),
  }),
}))

vi.mock('../RelationshipContent/index.js', () => ({
  RelationshipContent: (props: { filename?: string }) =>
    React.createElement('div', { 'data-testid': 'relationship-content' }, props.filename ?? ''),
}))

const rootCleanups: Array<() => void> = []

afterEach(() => {
  for (const cleanup of rootCleanups.splice(0)) {
    cleanup()
  }
})

describe('UploadComponentHasMany drag handle accessibility', () => {
  it('sets a meaningful accessible name on the drag handle when filename is present or absent', () => {
    const { container } = renderHasMany({
      fileDocs: [
        {
          relationTo: 'media',
          value: {
            id: 'file-1',
            filename: 'hero-image.png',
          },
        },
        {
          relationTo: 'media',
          value: {
            id: 'file-2',
          },
        },
        {
          relationTo: 'media',
          value: {
            id: 'file-3',
            filename: '   ',
          },
        },
      ],
    })

    const dragHandles = Array.from(container.querySelectorAll('.upload--has-many__drag'))

    expect(dragHandles).toHaveLength(3)
    expect(dragHandles[0]?.getAttribute('role')).toBe('button')
    expect(dragHandles[0]?.getAttribute('tabindex')).toBe('0')
    expect(dragHandles[0]?.getAttribute('aria-label')).toBe('Drag to reorder: hero-image.png')
    expect(dragHandles[1]?.getAttribute('aria-label')).toBe('Drag to reorder')
    expect(dragHandles[2]?.getAttribute('aria-label')).toBe('Drag to reorder')
  })

  it('has no axe-core aria-command-name violations on sortable drag handles', async () => {
    const { container } = renderHasMany({
      fileDocs: [
        {
          relationTo: 'media',
          value: {
            id: 'file-1',
            filename: 'hero-image.png',
          },
        },
        {
          relationTo: 'media',
          value: {
            id: 'file-2',
          },
        },
      ],
    })

    const results = await axe.run(container, {
      runOnly: {
        type: 'rule',
        values: ['aria-command-name'],
      },
    })

    expect(results.violations).toEqual([])
  })
})

function renderHasMany({
  fileDocs,
  isSortable = true,
}: {
  fileDocs: Array<{ relationTo: string; value: Record<string, unknown> }>
  isSortable?: boolean
}): { container: HTMLElement } {
  const container = document.createElement('div')
  document.body.appendChild(container)

  const root: Root = createRoot(container)

  act(() => {
    root.render(
      React.createElement(UploadComponentHasMany, {
        fileDocs,
        isSortable,
        onRemove: vi.fn(),
        onReorder: vi.fn(),
        reloadDoc: vi.fn(),
        serverURL: 'http://localhost:3000',
      }),
    )
  })

  rootCleanups.push(() => {
    act(() => {
      root.unmount()
    })
    container.remove()
  })

  return { container }
}
