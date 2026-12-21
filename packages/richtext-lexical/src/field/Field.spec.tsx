import type { EditorState, SerializedEditorState } from 'lexical'
import type { ReactNode } from 'react'

import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'

import type { SanitizedClientEditorConfig } from '../lexical/config/types.js'
import type { LexicalRichTextFieldProps } from '../types/index.js'

import { RichText } from './Field.js'

const { setValueMock, savedStateRef, capturedOnChangeRef } = vi.hoisted(() => ({
  capturedOnChangeRef: { current: null as ((editorState: EditorState) => void) | null },
  savedStateRef: { current: undefined as SerializedEditorState | undefined },
  setValueMock: vi.fn(),
}))

vi.mock('@payloadcms/translations', () => ({
  getTranslation: (label: unknown) => (typeof label === 'string' ? label : 'Rich Text'),
}))

vi.mock('@payloadcms/ui', () => ({
  BulkUploadProvider: ({ children }: { children: ReactNode }) => children,
  FieldDescription: () => null,
  FieldError: () => null,
  FieldLabel: () => null,
  isFieldRTL: () => false,
  RenderCustomComponent: ({ Fallback }: { Fallback: ReactNode }) => Fallback,
  useConfig: () => ({ config: { localization: false } }),
  useEditDepth: () => 1,
  useEffectEvent: <T extends (...args: never[]) => unknown>(fn: T) => fn,
  useField: () => ({
    customComponents: {},
    disabled: false,
    initialValue: savedStateRef.current,
    path: 'richText',
    setValue: setValueMock,
    showError: false,
    value: savedStateRef.current,
  }),
  useLocale: () => ({ code: 'en' }),
  useTranslation: () => ({ i18n: { language: 'en' } }),
}))

vi.mock('@payloadcms/ui/shared', () => ({
  mergeFieldStyles: () => undefined,
}))

vi.mock('../lexical/LexicalProvider.js', () => ({
  LexicalProvider: ({ onChange }: { onChange: (editorState: EditorState) => void }) => {
    capturedOnChangeRef.current = onChange
    return <div data-testid="mock-lexical-provider" />
  },
}))

vi.mock('../utilities/useRunDeprioritized.js', () => ({
  useRunDeprioritized: () => (fn: () => void) => {
    fn()
  },
}))

vi.mock('./RichTextViewProvider.js', () => ({
  useRichTextView: () => ({ isControlledByParent: false }),
}))

vi.mock('./ViewSelector.js', () => ({
  ViewSelector: () => null,
}))

const createSerializedState = (fields: Record<string, unknown>): SerializedEditorState => ({
  root: {
    type: 'root',
    children: [
      {
        type: 'paragraph',
        children: [
          {
            type: 'link',
            children: [
              {
                type: 'text',
                detail: 0,
                format: 0,
                mode: 'normal',
                style: '',
                text: 'Example link',
                version: 1,
              },
            ],
            direction: null,
            fields,
            format: '',
            id: 'link-node-1',
            indent: 0,
            version: 3,
          },
        ],
        direction: null,
        format: '',
        indent: 0,
        textFormat: 0,
        textStyle: '',
        version: 1,
      } as SerializedEditorState['root']['children'][number],
    ],
    direction: null,
    format: '',
    indent: 0,
    version: 1,
  },
})

const createMockEditorState = (json: SerializedEditorState): EditorState =>
  ({
    toJSON: () => json,
  }) as EditorState

const editorConfig: SanitizedClientEditorConfig = {
  admin: {},
  features: {
    converters: {
      html: [],
    },
    enabledFeatures: [],
    generatedTypes: {
      modifyOutputSchemas: [],
    },
    getSubFields: new Map(),
    getSubFieldsData: new Map(),
    hooks: {
      afterRead: [],
      beforeChange: [],
      beforeValidate: [],
    },
    i18n: {},
    nodes: [],
    plugins: [],
    props: {},
    sanitizedClientFeatures: new Map(),
    toolbarFixed: { groups: [] },
    toolbarInline: { groups: [] },
  },
  lexical: {},
} as SanitizedClientEditorConfig

const fieldProps: LexicalRichTextFieldProps = {
  clientFeatures: new Map(),
  featureClientSchemaMap: {},
  field: {
    name: 'richText',
    type: 'richText',
    label: 'Rich Text',
  },
  path: 'richText',
  schemaPath: 'richText',
}

test('does not mark form dirty when editorState.toJSON() only differs by undefined properties', async () => {
  setValueMock.mockClear()
  savedStateRef.current = createSerializedState({
    linkType: 'custom',
    newTab: false,
    url: 'https://example.com',
  })

  await render(<RichText editorConfig={editorConfig} {...fieldProps} />)

  expect(capturedOnChangeRef.current).not.toBeNull()

  // Simulate LinkEditor handleDrawerInitialize -> mergeNodeFields -> node.setFields
  // adding undefined properties for unset drawer fields.
  capturedOnChangeRef.current!(
    createMockEditorState(
      createSerializedState({
        doc: undefined,
        linkType: 'custom',
        newTab: false,
        someText: undefined,
        url: 'https://example.com',
      }),
    ),
  )

  expect(setValueMock).not.toHaveBeenCalled()

  // Actual value changes should still call setValue with undefined properties stripped.
  capturedOnChangeRef.current!(
    createMockEditorState(
      createSerializedState({
        doc: undefined,
        linkType: 'custom',
        newTab: false,
        url: 'https://updated.example.com',
      }),
    ),
  )

  expect(setValueMock).toHaveBeenCalledTimes(1)
  const updatedState = setValueMock.mock.calls[0]?.[0] as SerializedEditorState
  const paragraph = updatedState.root.children[0] as {
    children: Array<{ fields: Record<string, unknown> }>
  }
  const linkFields = paragraph.children[0]?.fields
  expect(linkFields).toEqual({
    linkType: 'custom',
    newTab: false,
    url: 'https://updated.example.com',
  })
  expect(Object.hasOwn(linkFields!, 'doc')).toBe(false)
})
