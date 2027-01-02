'use client'
import type { PlaceholderProps } from 'react-select'

import React from 'react'
import { components as SelectComponents } from 'react-select'

import type { Option } from '../types.js'

export const Placeholder: React.FC<PlaceholderProps<Option>> = (props) => {
  return (
    <SelectComponents.Placeholder
      {...props}
      // The combobox references this text with aria-describedby; avoid a second browse stop.
      innerProps={{ ...props.innerProps, 'aria-hidden': true }}
    />
  )
}
