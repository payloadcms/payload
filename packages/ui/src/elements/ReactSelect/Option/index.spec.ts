import type { GroupBase, OptionProps } from 'react-select'

import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Option as OptionType } from '../types.js'

import { Option } from './index.js'

afterEach(() => vi.unstubAllGlobals())

describe('Mac Chrome option selection state', () => {
  it.each([
    { isFocused: true, isMulti: true, isSelected: false, selected: false },
    { isFocused: false, isMulti: true, isSelected: true, selected: true },
    { isFocused: true, isMulti: false, isSelected: false, selected: true },
  ])('should expose selected=$selected for $isMulti multi and $isFocused focus', (state) => {
    vi.stubGlobal('window', { chrome: {} })
    const html = renderOption(state)

    expect(html).toContain(`aria-selected="${state.selected}"`)
  })

  it('should preserve the selection state supplied by react-select', () => {
    vi.stubGlobal('window', { chrome: {} })
    const html = renderOption({
      isFocused: true,
      isMulti: false,
      isSelected: false,
      upstreamSelected: false,
    })

    expect(html).toContain('aria-selected="false"')
  })

  it('should leave the Safari option workaround unchanged', () => {
    vi.stubGlobal('window', {})
    const html = renderOption({ isFocused: true, isMulti: true, isSelected: false })

    expect(html).not.toContain('aria-selected')
  })
})

function renderOption({
  isFocused,
  isMulti,
  isSelected,
  upstreamSelected,
}: {
  isFocused: boolean
  isMulti: boolean
  isSelected: boolean
  upstreamSelected?: boolean
}) {
  const props = {
    children: 'Example',
    cx: () => '',
    data: { label: 'Example', value: 'example' },
    getClassNames: () => '',
    getStyles: () => ({}),
    innerProps: { 'aria-selected': upstreamSelected, role: 'option' },
    isDisabled: false,
    isFocused,
    isMulti,
    isSelected,
    label: 'Example',
  } as unknown as OptionProps<OptionType, boolean, GroupBase<OptionType>>

  return renderToStaticMarkup(React.createElement(Option, props))
}
