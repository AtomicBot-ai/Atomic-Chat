import {
  forwardRef,
  type ComponentPropsWithoutRef,
  type ComponentType,
} from 'react'

export const ICON_STROKE_WIDTH = 1.8
// Fit the 24-unit glyph into 90% of the slot without changing the layout.
export const ICON_VIEW_BOX = '-1.3333 -1.3333 26.6667 26.6667'

export type IconProps = Omit<ComponentPropsWithoutRef<'svg'>, 'stroke'> & {
  size?: number | string
  title?: string
  /** Legacy callers may provide a width. UI icons always use the shared weight. */
  stroke?: number | string
  absoluteStrokeWidth?: boolean
}

export type InterfaceIcon = ReturnType<typeof withIconoir>

type GlyphProps = React.ComponentPropsWithRef<'svg'>

export function withIconoir(
  Glyph: ComponentType<GlyphProps>,
  name: string,
  options: {
    filled?: boolean
    flipX?: boolean
    selected?: ComponentType<GlyphProps> | 'fill' | 'bold'
  } = {}
) {
  const Icon = forwardRef<SVGSVGElement, IconProps>(
    ({ size = 24, style, ...props }, ref) => {
      delete props.stroke
      delete props.absoluteStrokeWidth
      const svgProps = {
        'aria-hidden':
          props['aria-label'] || props['aria-labelledby'] ? undefined : true,
        'focusable': 'false',
        'width': size,
        'height': size,
        'viewBox': ICON_VIEW_BOX,
        ...(options.filled ? { fill: 'currentColor' } : {}),
        ...(props as Omit<IconProps, 'stroke' | 'absoluteStrokeWidth'>),
        ref,
        'data-iconoir': name,
        'strokeWidth': ICON_STROKE_WIDTH,
        'style': options.flipX ? { scale: '-1 1', ...style } : style,
      } as const
      const selected = options.selected
      if (!selected) return <Glyph {...svgProps} />

      const Selected = typeof selected === 'string' ? Glyph : selected
      const variantProps = {
        'width': 24,
        'height': 24,
        'viewBox': '0 0 24 24',
        'overflow': 'visible',
        // Container utilities also target descendant SVGs. Keep each glyph's
        // viewport in the outer icon's coordinates, and inherit its color.
        'style': { width: 24, height: 24, color: 'inherit' },
        'strokeWidth': ICON_STROKE_WIDTH,
        'focusable': 'false',
        'aria-hidden': true,
      } as const
      return (
        <svg
          fill="none"
          {...svgProps}
          data-selectable-icon=""
          data-icon-selection={
            typeof selected === 'string' ? selected : undefined
          }
        >
          <Glyph {...variantProps} data-icon-outline="" />
          <Selected
            {...variantProps}
            data-icon-solid=""
            display="none"
            {...(selected === 'fill' ? { fill: 'currentColor' } : {})}
            {...(selected === 'bold' ? { strokeWidth: 3.3 } : {})}
          />
        </svg>
      )
    }
  )
  Icon.displayName = `Iconoir(${name})`
  return Icon
}
