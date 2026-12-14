'use client'

import type { ComponentProps } from 'react'

import { Button, MoreButton, PlusIcon, Popup, PopupList, useTranslation } from '@payloadcms/ui'
import React from 'react'

import { Section } from '../shared.js'

type ButtonProps = ComponentProps<typeof Button>

const styles: Array<ButtonProps['buttonStyle']> = [
  'primary',
  'secondary',
  'pill',
  'dashed',
  'destructive',
  'ghost',
]

const sizes: Array<ButtonProps['size']> = ['medium', 'large']

const StyleRow: React.FC<{
  disabled?: boolean
  size: ButtonProps['size']
  style: ButtonProps['buttonStyle']
}> = ({ disabled, size, style }) => (
  <div style={{ alignItems: 'center', display: 'flex', gap: '1rem' }}>
    <Button buttonStyle={style} disabled={disabled} size={size}>
      Click here
    </Button>
    <Button
      buttonStyle={style}
      disabled={disabled}
      icon={<PlusIcon />}
      iconPosition="left"
      size={size}
    >
      Click here
    </Button>
    <Button
      buttonStyle={style}
      disabled={disabled}
      icon={<PlusIcon />}
      iconPosition="right"
      size={size}
    >
      Click here
    </Button>
  </div>
)

function MoreButtonExample() {
  const { t } = useTranslation()

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
      <strong>MoreButton</strong>
      <div style={{ display: 'flex', gap: '1rem' }}>
        <Popup
          button={<MoreButton aria-label={t('general:moreOptions')} />}
          buttonType="custom"
          popupType="menu"
          render={({ close }) => (
            <PopupList.ButtonGroup>
              <PopupList.Button onClick={() => close()}>{t('general:close')}</PopupList.Button>
            </PopupList.ButtonGroup>
          )}
        />
        <MoreButton aria-label={t('general:moreOptions')} disabled />
      </div>
    </div>
  )
}

export const ButtonSection: React.FC<{ selectedComponent: string }> = ({ selectedComponent }) => (
  <Section columns={1} id="button" selectedComponent={selectedComponent} title="Button">
    <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>
      {styles.map((style) => (
        <div key={style} style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          <strong style={{ textTransform: 'capitalize' }}>{style}</strong>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            {sizes.map((size) => (
              <div key={size} style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                <span style={{ color: 'var(--text-secondary)', fontSize: '0.75rem' }}>{size}</span>
                <div style={{ display: 'flex', gap: '2rem' }}>
                  <StyleRow size={size} style={style} />
                  <StyleRow disabled size={size} style={style} />
                  <Button buttonStyle={style} loading size={size}>
                    Click here
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}

      <MoreButtonExample />

      {/* SubMenu (Split Button) */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
        <strong>With SubMenu (Split Button)</strong>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          {(['medium', 'large'] as const).map((size) => (
            <div key={size} style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
              <span style={{ color: 'var(--text-secondary)', fontSize: '0.75rem' }}>{size}</span>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1rem' }}>
                {(['primary', 'secondary', 'destructive', 'ghost'] as const).map((style) => (
                  <Button
                    buttonStyle={style}
                    id={`submenu-${style}-${size}`}
                    key={style}
                    size={size}
                    SubMenuPopupContent={({ close }) => (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                        <Button buttonStyle="ghost" onClick={close} size="medium">
                          Option 1
                        </Button>
                        <Button buttonStyle="ghost" onClick={close} size="medium">
                          Option 2
                        </Button>
                        <Button buttonStyle="ghost" onClick={close} size="medium">
                          Option 3
                        </Button>
                      </div>
                    )}
                  >
                    {style}
                  </Button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  </Section>
)
