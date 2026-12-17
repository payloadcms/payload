import './index.css'

export type IconProps = {
  readonly className?: string
  readonly color?: 'secondary'
}

export type SizedIconProps = IconProps & {
  readonly size?: 16 | 24
}

export function getIconClassName({ className, color, name }: IconProps & { name?: string }) {
  return ['icon', name && `icon--${name}`, color === 'secondary' && 'icon--secondary', className]
    .filter(Boolean)
    .join(' ')
}
