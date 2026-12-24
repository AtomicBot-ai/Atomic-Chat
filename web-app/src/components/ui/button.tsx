import './atomic-controls.css'
import * as React from 'react'
import { Slot } from '@radix-ui/react-slot'
import { cva, type VariantProps } from 'class-variance-authority'

import { cn } from '@/lib/utils'

const secondaryFill = 'bg-accent/60 hover:bg-accent dark:bg-accent/50 dark:hover:bg-accent/80'

// Reference: https://uistacks.dev/components/button. Text sizes preserve the
// reference; vertical padding adds 2px per edge, icons are 2–4px smaller.
const buttonVariants = cva(
  'atomic-button inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-medium transition-[background-color,color,opacity,transform] disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none shrink-0 [&_svg]:shrink-0 outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive cursor-pointer',
  {
    variants: {
      variant: {
        default:
          'bg-primary rounded-full text-primary-foreground hover:bg-primary/90',
        destructive:
          `${secondaryFill} text-destructive focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40`,
        outline: `${secondaryFill} text-foreground`,
        // UI Stacks proportions adapted to Atomic: both quiet variants are flat fills.
        // Borders stay reserved for fields and menus.
        secondary: `${secondaryFill} text-foreground`,
        ghost:
          'hover:bg-accent rounded-full hover:text-accent-foreground dark:hover:bg-accent/50',
        link: 'text-primary underline-offset-4 hover:underline',
        // The legacy accent is still used by server pages outside the shared management style.
        import:
          'rounded-full bg-[#b8e5da] text-[#183d34] hover:brightness-110 dark:bg-[#b8e5da] dark:text-[#183d34]',
      },
      size: {
        default:
          'h-10 gap-2 px-3.5 py-2.5 text-[13px] leading-5 [&_svg]:size-4',
        xs: 'h-8 gap-1 px-2.5 py-2 text-[12px] leading-4 [&_svg]:size-3.5',
        sm: 'h-9 gap-1.5 px-3 py-[9px] text-[13px] leading-[18px] [&_svg]:size-3.5',
        xl: 'h-[52px] gap-2 px-5 py-3.5 text-[16px] leading-6 [&_svg]:size-[18px]',
        lg: 'h-11 gap-2 px-4 py-3 text-[14px] leading-5 [&_svg]:size-4',
        icon: 'size-9 [&_svg]:size-4',
        'icon-xs': 'size-6 [&_svg]:size-3.5',
        'icon-sm': 'size-7 [&_svg]:size-3.5',
        'icon-lg': 'size-10 [&_svg]:size-[18px]',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  }
)

function Button({
  className,
  variant = 'default',
  size = 'default',
  asChild = false,
  ...props
}: React.ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot : 'button'

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
