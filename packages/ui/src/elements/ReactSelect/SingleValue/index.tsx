'use client'
import type { SingleValueProps } from 'react-select'

import React from 'react'
import { components as SelectComponents } from 'react-select'

import type { Option } from '../types.js'

const baseClass = 'react-select--single-value'

export const SingleValue: React.FC<SingleValueProps<Option>> = (props) => {
  const { children, className } = props
  const { id, title, ...innerProps } = props.innerProps ?? {}

  return (
    <SelectComponents.SingleValue
      {...props}
      className={[baseClass, className].filter(Boolean).join(' ')}
      innerProps={innerProps}
    >
      <span aria-hidden={id ? true : undefined} id={id} title={title}>
        {children}
      </span>
    </SelectComponents.SingleValue>
  )
}
