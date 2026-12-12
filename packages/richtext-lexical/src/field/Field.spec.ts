import type { ComponentProps } from 'react'

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const useFieldMock = vi.hoisted(() => vi.fn())

vi.mock('@payloadcms/ui', () => {
  const Noop = () => null

  return {
    BulkUploadProvider: Noop,
    FieldDescription: Noop,
    FieldError: Noop,
    FieldLabel: Noop,
    isFieldRTL: () => false,
    RenderCustomComponent: Noop,
    useConfig: () => ({ config: { localization: false } }),
    useEditDepth: () => 0,
    useEffectEvent: (fn: unknown) => fn,
    useField: useFieldMock,
    useLocale: () => ({ code: 'en' }),
    useTranslation: () => ({ i18n: { language: 'en', t: (key: string) => key } }),
  }
})

vi.mock('@payloadcms/ui/shared', () => ({
  mergeFieldStyles: () => ({}),
}))

vi.mock('../lexical/LexicalProvider.js', () => ({
  LexicalProvider: () => null,
}))

vi.mock('./ViewSelector.js', () => ({
  ViewSelector: () => null,
}))

vi.mock('./RichTextViewProvider.js', () => ({
  useRichTextView: () => ({ isControlledByParent: true }),
}))

vi.mock('../utilities/useRunDeprioritized.js', () => ({
  useRunDeprioritized: () => () => Promise.resolve(),
}))

import { RichText } from './Field.js'

type ClientValidate = (value: unknown, options: Record<string, unknown>) => unknown

type RichTextProps = ComponentProps<typeof RichText>

const renderField = (props: Partial<RichTextProps>) => {
  const fullProps = {
    editorConfig: {},
    field: { name: 'body', type: 'richText', admin: {}, required: true },
    path: 'body',
    schemaPath: 'body',
    ...props,
  } as RichTextProps

  renderToStaticMarkup(createElement(RichText, fullProps))

  return useFieldMock.mock.calls.at(-1)?.[0].validate as ClientValidate
}

describe('RichText field client validation', () => {
  beforeEach(() => {
    useFieldMock.mockReset()
    useFieldMock.mockReturnValue({
      customComponents: {},
      initialValue: undefined,
      path: 'body',
      setValue: () => {},
      showError: false,
      value: undefined,
    })
  })

  it('returns no verdict when no client validate function was provided', () => {
    // useField treats `undefined` as "no verdict" and keeps the error the server returned.
    // Returning `true` would clear that error as soon as the field mounts again.
    const validate = renderField({})

    expect(validate(undefined, {})).toBeUndefined()
  })

  it('uses the provided client validate function when there is one', () => {
    const validateProp = vi.fn((): string => 'custom error')
    const validate = renderField({ validate: validateProp })

    expect(validate('value', {})).toBe('custom error')
    expect(validateProp).toHaveBeenCalledWith('value', expect.objectContaining({ required: true }))
  })
})
