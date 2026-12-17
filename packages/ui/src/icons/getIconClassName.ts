import './index.css'

export type IconProps = {
  readonly className?: string
  readonly color?: 'secondary'
}

export type SizedIconProps = {
  readonly size?: 16 | 24
} & IconProps

export function getIconClassName({ name, className, color }: { name?: string } & IconProps) {
  return ['icon', name && `icon--${name}`, color === 'secondary' && 'icon--secondary', className]
    .filter(Boolean)
    .join(' ')
}
