import type { SizedIconProps } from '../getIconClassName.js'

import React from 'react'

import { getIconClassName } from '../getIconClassName.js'

export const DiagramIcon: React.FC<SizedIconProps> = ({ className, color, size = 24 }) => (
  <svg
    aria-hidden="true"
    className={getIconClassName({ className, color })}
    fill="none"
    height={size}
    viewBox="0 0 24 24"
    width={size}
    xmlns="http://www.w3.org/2000/svg"
  >
    <path
      d="M16.653 5.008A1.5 1.5 0 0 1 18 6.5v2l-.008.153a1.5 1.5 0 0 1-1.339 1.34L16.5 10h-2a1.5 1.5 0 0 1-1.492-1.347L13 8.5V8h-.5a.5.5 0 0 0-.5.5v7a.5.5 0 0 0 .5.5h.5v-.5a1.5 1.5 0 0 1 1.5-1.5h2l.153.008A1.5 1.5 0 0 1 18 15.5v2l-.008.153a1.5 1.5 0 0 1-1.339 1.34L16.5 19h-2a1.5 1.5 0 0 1-1.492-1.347L13 17.5V17h-.5a1.5 1.5 0 0 1-1.5-1.5v-3h-1v.5l-.008.153a1.5 1.5 0 0 1-1.339 1.34L8.5 14.5h-2a1.5 1.5 0 0 1-1.492-1.347L5 13v-2a1.5 1.5 0 0 1 1.5-1.5h2l.153.008A1.5 1.5 0 0 1 10 11v.5h1v-3A1.5 1.5 0 0 1 12.5 7h.5v-.5A1.5 1.5 0 0 1 14.5 5h2zM14.5 15a.5.5 0 0 0-.5.5v2a.5.5 0 0 0 .5.5h2a.5.5 0 0 0 .5-.5v-2a.5.5 0 0 0-.5-.5zm-8-4.5a.5.5 0 0 0-.5.5v2a.5.5 0 0 0 .5.5h2A.5.5 0 0 0 9 13v-2a.5.5 0 0 0-.5-.5zm8-4.5a.5.5 0 0 0-.5.5v2a.5.5 0 0 0 .5.5h2a.5.5 0 0 0 .5-.5v-2a.5.5 0 0 0-.5-.5z"
      fill="currentColor"
    />
  </svg>
)
