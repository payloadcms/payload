import type { SizedIconProps } from '../getIconClassName.js'

import React from 'react'

import { getIconClassName } from '../getIconClassName.js'

import './index.css'

type Direction = 'down' | 'left' | 'right' | 'up'

const paths = {
  // icon-16-arrow-up
  16: 'M8 12a.5.5 0 0 1-.5-.5V4.707L4.354 7.854a.5.5 0 1 1-.708-.707l4-4a.5.5 0 0 1 .708 0l4 4a.5.5 0 0 1-.708.707L8.5 4.707V11.5a.5.5 0 0 1-.5.5',
  // icon-24-arrow-up-small
  24: 'M12 16a.5.5 0 0 1-.5-.5V8.707l-3.146 3.147a.5.5 0 0 1-.708-.708l4-4a.5.5 0 0 1 .708 0l4 4a.5.5 0 0 1-.708.708L12.5 8.707V15.5a.5.5 0 0 1-.5.5',
}

const rotations: Record<Direction, number> = {
  down: 180,
  left: -90,
  right: 90,
  up: 0,
}

export const ArrowIcon: React.FC<
  SizedIconProps & {
    readonly direction?: Direction
  }
> = ({ className, color, direction = 'up', size = 24 }) => (
  <svg
    className={getIconClassName({ className, color, name: 'arrow' })}
    fill="none"
    height={size}
    style={{
      transform: rotations[direction] ? `rotate(${rotations[direction]}deg)` : undefined,
    }}
    viewBox={`0 0 ${size} ${size}`}
    width={size}
    xmlns="http://www.w3.org/2000/svg"
  >
    <path clipRule="evenodd" d={paths[size]} fill="currentColor" fillRule="evenodd" />
  </svg>
)
