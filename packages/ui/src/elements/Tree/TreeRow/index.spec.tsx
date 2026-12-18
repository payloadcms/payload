import { afterEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'

import type { TreeRowToggleProps } from './index.js'

import { TreeRow } from './index.js'

function Toggle({ extraButtonProps, icon, ...props }: TreeRowToggleProps) {
  return (
    <button {...props} {...extraButtonProps}>
      {icon}
    </button>
  )
}

function PendingRow({ isPending }: { isPending: boolean }) {
  return (
    <TreeRow
      depth={0}
      hasChildren
      isExpanded
      isPending={isPending}
      layout="floating"
      onToggle={() => {}}
      renderToggle={Toggle}
      toggleLabel="Collapse folder"
    >
      Folder
    </TreeRow>
  )
}

afterEach(() => {
  vi.useRealTimers()
})

test('delays the spinner on mount and on consecutive pending operations', async () => {
  vi.useFakeTimers()
  const screen = await render(<PendingRow isPending />)
  const toggle = screen.getByRole('button', { name: 'Collapse folder' }).element()
  const spinner = () => toggle.querySelector('.icon--spinner')

  expect(spinner()).toBeNull()
  await vi.advanceTimersByTimeAsync(199)
  expect(spinner()).toBeNull()
  await vi.advanceTimersByTimeAsync(1)
  await vi.waitFor(() => expect(spinner()).not.toBeNull())

  await screen.rerender(<PendingRow isPending={false} />)
  expect(spinner()).toBeNull()
  await screen.rerender(<PendingRow isPending />)
  expect(spinner()).toBeNull()
  await vi.advanceTimersByTimeAsync(200)
  await vi.waitFor(() => expect(spinner()).not.toBeNull())
  await screen.rerender(<PendingRow isPending={false} />)
  expect(spinner()).toBeNull()
})

test('keeps connectors within each row in a positioned container', async () => {
  const screen = await render(
    <div data-testid="rows" style={{ position: 'relative' }}>
      {['First row', 'Second row'].map((title, index) => (
        <TreeRow
          key={title}
          position={{
            ancestorContinues: [],
            indent: 1,
            isLastRendered: index === 1,
            isLastSibling: index === 1,
          }}
        >
          {title}
        </TreeRow>
      ))}
    </div>,
  )

  const rows = screen.getByTestId('rows').element().querySelectorAll('.tree-row')
  expect(rows).toHaveLength(2)
  for (const row of rows) {
    const connectors = row.querySelector('.tree-connectors')!
    const rowBounds = row.getBoundingClientRect()
    const connectorBounds = connectors.getBoundingClientRect()
    expect(connectorBounds.top).toBeCloseTo(rowBounds.top)
    expect(connectorBounds.height).toBeCloseTo(rowBounds.height)
  }
})
