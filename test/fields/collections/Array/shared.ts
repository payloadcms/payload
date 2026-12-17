import type { RequiredDataFromCollection } from 'payload'

import type { ArrayField } from '../../payload-types.js'

import { arrayDefaultValue } from './index.js'

export const arrayDoc: RequiredDataFromCollection<ArrayField> = {
  arrayWithMinRows: [
    {
      text: 'first row',
    },
    {
      text: 'second row',
    },
  ],
  collapsedArray: [
    {
      text: 'initialize collapsed',
    },
  ],
  items: [
    {
      text: 'first row',
    },
    {
      text: 'second row',
    },
    {
      text: 'third row',
    },
    {
      text: 'fourth row',
    },
    {
      text: 'fifth row',
    },
    {
      text: 'sixth row',
    },
  ],
  localized: arrayDefaultValue,
  title: 'array doc 1',
}

export const anotherArrayDoc: RequiredDataFromCollection<ArrayField> = {
  arrayWithMinRows: [
    {
      text: 'first row',
    },
    {
      text: 'second row',
    },
  ],
  collapsedArray: [
    {
      text: 'initialize collapsed',
    },
  ],
  items: [
    {
      text: 'first row',
    },
    {
      text: 'second row',
    },
    {
      text: 'third row',
    },
  ],
  localized: arrayDefaultValue,
  title: 'array doc 2',
}

export const nestedSelectDocs = {
  empty: {
    ...arrayDoc,
    potentiallyEmptyArray: [{ array: [{ days: [] }] }],
    title: 'Empty days',
  },
  monday: {
    ...arrayDoc,
    potentiallyEmptyArray: [{ array: [{ days: ['monday'] }] }],
    title: 'Monday only',
  },
  mixed: {
    ...arrayDoc,
    potentiallyEmptyArray: [{ array: [{ days: [] }, { days: ['monday'] }] }],
    title: 'Mixed days',
  },
} satisfies Record<string, RequiredDataFromCollection<ArrayField>>
