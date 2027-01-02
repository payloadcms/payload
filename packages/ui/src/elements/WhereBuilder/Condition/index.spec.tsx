import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'

import type { ReducedField } from '../types.js'

import { Condition } from './index.js'

vi.mock('../../../providers/Translation/index.js', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock('../../ReactSelect/index.js', () => ({
  ReactSelect: ({
    options,
    onChange,
  }: {
    onChange: (option: { label: string; value: string }) => void
    options: { label: string; value: string }[]
  }) => (
    <div>
      {options.map((option) => (
        <button key={option.value} onClick={() => onChange(option)} type="button">
          {option.label}
        </button>
      ))}
    </div>
  ),
}))

vi.mock('./DefaultFilter/index.js', () => ({
  DefaultFilter: ({ value }: { value: string }) => (
    <input aria-label="Condition value" readOnly value={value ?? ''} />
  ),
}))

const authors: ReducedField = {
  field: { name: 'authors', relationTo: 'users', type: 'relationship' },
  fieldPath: 'authors',
  label: 'Authors',
  operators: [
    { label: 'Exists', value: 'exists' },
    { label: 'Equals', value: 'equals' },
    { label: 'Not equals', value: 'not_equals' },
  ],
}

test.each(['true', 'false'])(
  'should discard an exists value %s when switching to equals',
  async (value) => {
    const updateCondition = vi.fn()
    const screen = await render(
      <Condition
        addCondition={vi.fn()}
        andIndex={0}
        disableRemoveButton={false}
        fieldPath="authors"
        isFirstCondition
        join="and"
        operator="exists"
        orIndex={0}
        reducedFields={[authors]}
        removeCondition={vi.fn()}
        updateCondition={updateCondition}
        updateJoin={vi.fn()}
        value={value}
      />,
    )
    const input = screen.getByRole('textbox', { name: 'Condition value' })
    await expect.element(input).toHaveValue(value)
    await screen.getByRole('button', { name: 'Equals', exact: true }).click()
    expect(updateCondition).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'operator', operator: 'equals', value: undefined }),
    )
    await expect.element(input).toHaveValue('')
  },
)

test('should preserve a relationship value when switching between ordinary operators', async () => {
  const updateCondition = vi.fn()
  const screen = await render(
    <Condition
      addCondition={vi.fn()}
      andIndex={0}
      disableRemoveButton={false}
      fieldPath="authors"
      isFirstCondition
      join="and"
      operator="equals"
      orIndex={0}
      reducedFields={[authors]}
      removeCondition={vi.fn()}
      updateCondition={updateCondition}
      updateJoin={vi.fn()}
      value="123"
    />,
  )
  await screen.getByRole('button', { name: 'Not equals', exact: true }).click()
  expect(updateCondition).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'operator', operator: 'not_equals', value: '123' }),
  )
  await expect.element(screen.getByRole('textbox', { name: 'Condition value' })).toHaveValue('123')
})
