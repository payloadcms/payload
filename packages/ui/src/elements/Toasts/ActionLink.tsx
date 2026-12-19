'use client'
import React from 'react'
import { toast } from 'sonner'

import { Link } from '../Link/index.js'

/**
 * A toast action that opens another page. A link, unlike a button that pushes a route, lets the
 * page being left ask about its unsaved changes first. Like a toast button, it closes its toast.
 */
export const ToastActionLink: React.FC<{
  children: React.ReactNode
  href: string
  toastID?: number | string
}> = ({ children, href, toastID }) => (
  <Link
    className="payload-toast-action-button"
    href={href}
    onClick={() => {
      if (toastID !== undefined) {
        toast.dismiss(toastID)
      }
    }}
  >
    {children}
  </Link>
)
