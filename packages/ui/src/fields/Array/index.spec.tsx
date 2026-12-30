import React from 'react'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'

import { TranslationProvider } from '../../providers/Translation/index.js'
import { ArrayRow } from './ArrayRow.js'

vi.mock('../../forms/RenderFields/index.js', () => ({
  RenderFields: () => null,
}))

vi.mock('../../forms/RowLabel/index.js', () => ({
  RowLabel: (props: { CustomComponent?: React.ReactNode }) => props.CustomComponent ?? null,
}))

test('array row header spans the collapsible header width', async () => {
  await render(
    <div style={{ width: '640px' }}>
      <TranslationProvider
        dateFNSKey="en-US"
        fallbackLang="en"
        language="en"
        languageOptions={[{ label: 'English', value: 'en' }]}
        translations={{}}
      >
        <ArrayRow
          addRow={vi.fn()}
          attributes={{}}
          copyRow={vi.fn()}
          CustomRowLabel={
            <div
              style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}
              data-testid="custom-row-label"
            >
              <span>Left label</span>
              <span>Right label</span>
            </div>
          }
          duplicateRow={vi.fn()}
          errorCount={0}
          fields={[]}
          isDragging={false}
          labels={{ singular: 'Row' }}
          listeners={{}}
          moveRow={vi.fn()}
          parentPath="rows"
          pasteRow={vi.fn()}
          pasteRowBelow={vi.fn()}
          path="rows.0"
          permissions={true}
          readOnly
          removeRow={vi.fn()}
          row={{ collapsed: false, id: 'row-1' }}
          rowCount={1}
          rowIndex={0}
          schemaPath="rows"
          scrollIdPrefix="rows"
          setActivatorNodeRef={vi.fn()}
          setCollapse={vi.fn()}
          setNodeRef={vi.fn()}
          transform=""
          transition=""
        />
      </TranslationProvider>
    </div>,
  )

  const headerWrap = document.querySelector<HTMLElement>('.collapsible__header-wrap')
  const rowHeader = document.querySelector<HTMLElement>('.array-field__row-header')

  expect(headerWrap).not.toBeNull()
  expect(rowHeader).not.toBeNull()

  await expect.poll(() => rowHeader!.getBoundingClientRect().width).toBeGreaterThan(400)
  expect(rowHeader!.getBoundingClientRect().width).toBeLessThanOrEqual(
    headerWrap!.getBoundingClientRect().width + 1,
  )
})
