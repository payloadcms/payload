'use client'
import React from 'react'

import type { Props } from './types.js'

import { ChevronIcon } from '../../icons/Chevron/index.js'
import { useTranslation } from '../../providers/Translation/index.js'
import { ButtonBase } from '../ButtonBase/index.js'
import { Link } from '../Link/index.js'
import { Popup } from '../Popup/index.js'

export { ButtonContents } from '../ButtonBase/index.js'

export const Button: React.FC<Props> = (props) => {
  const {
    id,
    disabled,
    el,
    enableSubMenu,
    extraButtonProps,
    popupAriaLabel,
    popupIconSize,
    size = 'medium',
    SubMenuPopupContent,
    to,
    url,
  } = props

  const { t } = useTranslation()

  return (
    <ButtonBase
      {...props}
      el={el === 'link' ? Link : el}
      extraButtonProps={
        el === 'link' ? { ...extraButtonProps, href: to || url, prefetch: false } : extraButtonProps
      }
      SubMenu={
        SubMenuPopupContent ? (
          <Popup
            button={<ChevronIcon size={popupIconSize} />}
            buttonAriaLabel={popupAriaLabel || t('general:moreOptions')}
            buttonSize={size}
            className={disabled && !enableSubMenu ? 'btn--popup-disabled' : ''}
            disabled={disabled && !enableSubMenu}
            horizontalAlign="right"
            id={`${id}-popup`}
            noBackground
            popupType="menu"
            render={({ close }) => SubMenuPopupContent({ close: () => close() })}
            size="small"
            verticalAlign="bottom"
          />
        ) : undefined
      }
    />
  )
}
