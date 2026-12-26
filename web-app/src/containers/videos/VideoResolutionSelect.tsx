import { memo } from 'react'
import { IconChevronDown } from '@/components/icons/tabler'

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { ImageField } from '@/containers/images/ImageField'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { formatMegapixels } from '@/lib/diffusion/size'
import { cn } from '@/lib/utils'

type VideoResolutionSelectProps = {
  width: number
  height: number
  /** The sizes the loaded family was trained at; the menu offers exactly these. */
  presets: readonly [number, number][]
  disabled?: boolean
  onChange: (size: { width: number; height: number }) => void
}

/** The Images size pill (`ImageSizeControl`), so the two columns read alike. */
const pillClass =
  'flex h-9 min-w-0 flex-1 items-center gap-2 rounded-full bg-secondary/65 px-3.5 text-sm transition-colors'

/**
 * One pill menu of the family's resolution presets. A video model has a
 * short list of sizes it was trained at, so there is no aspect ratio and
 * no free width and height: the menu is the whole control. Like the Images
 * Resolution pill it reads the size on the left and its megapixels on the
 * right.
 */
export const VideoResolutionSelect = memo(function VideoResolutionSelect({
  width,
  height,
  presets,
  disabled,
  onChange,
}: VideoResolutionSelectProps) {
  const { t } = useTranslation()
  const label = (w: number, h: number) =>
    `${w} × ${h}${h > w ? t('videos:form.portraitSuffix') : ''}`
  const megapixels = (w: number, h: number) =>
    t('images:size.megapixels', { mp: formatMegapixels(w, h) })

  return (
    <ImageField
      label={t('videos:form.resolution')}
      hint={t('videos:form.resolutionHint')}
    >
      {/* A row, as on Images: in the field's column the pill's `flex-1`
          would size its height and squash it to one text line. */}
      <div className="flex items-center">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              disabled={disabled}
              aria-label={t('videos:form.resolution')}
              data-media-field-control
              data-testid="video-resolution"
              className={cn(
                pillClass,
                'cursor-pointer justify-between outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50'
              )}
            >
              <span className="truncate tabular-nums">
                {label(width, height)}
              </span>
              <span
                className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground"
                data-testid="video-resolution-megapixels"
              >
                {megapixels(width, height)}
              </span>
              <IconChevronDown
                size={16}
                className="shrink-0 text-muted-foreground"
              />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            data-media-field-menu
            align="start"
            className="max-h-[min(18rem,var(--radix-dropdown-menu-content-available-height))] w-(--radix-dropdown-menu-trigger-width) min-w-0 border-0 overflow-y-auto"
          >
            {presets.map(([w, h]) => (
              <DropdownMenuItem
                data-selected={w === width && h === height}
                key={`${w}x${h}`}
                data-testid={`video-resolution-${w}x${h}`}
                className={cn(
                  'cursor-pointer justify-between tabular-nums',
                  w === width && h === height && 'bg-secondary-foreground/8'
                )}
                onClick={() => onChange({ width: w, height: h })}
              >
                <span>{label(w, h)}</span>
                <span className="text-xs text-muted-foreground">
                  {megapixels(w, h)}
                </span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </ImageField>
  )
})

export default VideoResolutionSelect
