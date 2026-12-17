import type { IconProps } from '../getIconClassName.js'

import React from 'react'

import { getIconClassName } from '../getIconClassName.js'

import './index.css'

const paths = {
  26: {
    circle:
      'M13 21C17.4183 21 21 17.4183 21 13C21 8.58172 17.4183 5 13 5C8.58172 5 5 8.58172 5 13C5 17.4183 8.58172 21 13 21Z',
    symbol: 'M15.4001 10.5996L10.6001 15.3996M10.6001 10.5996L15.4001 15.3996',
  },
}

export const ErrorIcon: React.FC<
  IconProps & {
    readonly size?: 26
  }
> = ({ className, color, size = 26 }) => (
  <svg
    className={getIconClassName({ className, color, name: 'error' })}
    fill="none"
    height={size}
    viewBox={`0 0 ${size} ${size}`}
    width={size}
    xmlns="http://www.w3.org/2000/svg"
  >
    <path className="icon__circle" d={paths[size].circle} />
    <path
      className="icon__symbol"
      d={paths[size].symbol}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
)
