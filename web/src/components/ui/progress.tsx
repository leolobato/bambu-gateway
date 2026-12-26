import * as React from "react"
import * as ProgressPrimitive from "@radix-ui/react-progress"

import { cn } from "@/lib/utils"

export function progressPercent(value: number | null | undefined) {
  return value != null && Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : null
}

const Progress = React.forwardRef<
  React.ElementRef<typeof ProgressPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof ProgressPrimitive.Root>
>(({ className, value, ...props }, ref) => (
  <ProgressPrimitive.Root
    ref={ref}
    value={value}
    className={cn(
      "relative h-2 w-full overflow-hidden rounded-full bg-primary/20",
      className
    )}
    {...props}
  >
    <ProgressPrimitive.Indicator
      className={cn(
        "h-full bg-primary",
        value == null ? "w-1/3 mx-auto motion-safe:animate-pulse" : "w-full transition-transform"
      )}
      style={value == null ? undefined : {
        transform: `translateX(-${100 - (value / (props.max || 100)) * 100}%)`
      }}
    />
  </ProgressPrimitive.Root>
))
Progress.displayName = ProgressPrimitive.Root.displayName

export { Progress }
