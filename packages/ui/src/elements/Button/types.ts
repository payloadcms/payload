import type React from 'react'

import type { ButtonBaseProps } from '../ButtonBase/types.js'

export type Props = {
  /**
   * Setting to `true` will allow the submenu to be opened when the button is disabled
   */
  enableSubMenu?: boolean
  popupAriaLabel?: string
  /**
   * Size of the chevron icon in the split-button popup trigger.
   * @default 24
   */
  popupIconSize?: 16 | 24
  SubMenuPopupContent?: (props: { close: () => void }) => React.ReactNode
  to?: string
} & Omit<ButtonBaseProps, 'SubMenu'>
