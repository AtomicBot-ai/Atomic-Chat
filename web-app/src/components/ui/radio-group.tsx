import './atomic-controls.css'
import * as React from "react"
import * as RadioGroupPrimitive from "@radix-ui/react-radio-group"
import { cn } from "@/lib/utils"

function RadioGroup({
  className,
  ...props
}: React.ComponentProps<typeof RadioGroupPrimitive.Root>) {
  return (
    <RadioGroupPrimitive.Root
      data-slot="radio-group"
      className={cn("grid gap-3", className)}
      {...props}
    />
  )
}

function RadioGroupItem({
  variant = "dot",
  className,
  ...props
}: React.ComponentProps<typeof RadioGroupPrimitive.Item> & { variant?: "dot" | "segment" }) {
  return (
    <RadioGroupPrimitive.Item
      data-slot="radio-group-item"
      className={cn(
        variant === "segment" ? "atomic-segment" : "atomic-radio",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-invalid:border-destructive disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      {...props}
    />
  )
}

/** For selection rows that already provide their own keyboard and ARIA state. */
function RadioDot({ checked }: { checked: boolean }) {
  return <span aria-hidden="true" className="atomic-radio" data-state={checked ? "checked" : "unchecked"} />
}

export { RadioGroup, RadioGroupItem, RadioDot }
