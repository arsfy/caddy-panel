import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"
import { Loader2 } from "lucide-react"
import { cn } from "@/lib/utils"

const buttonVariants = cva(
  "relative inline-flex select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-md text-xs font-medium transition-[background-color,border-color,color,box-shadow,transform] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 active:translate-y-px disabled:pointer-events-none disabled:opacity-45 cursor-pointer [&_svg]:size-3.5 [&_svg]:shrink-0 aria-busy:[&>svg:not(.animate-spin)]:hidden",
  {
    variants: {
      variant: {
        default:
          "bg-emerald-500 text-zinc-950 font-semibold shadow-[inset_0_1px_0_rgb(255_255_255/0.25),0_1px_2px_rgb(0_0_0/0.4)] hover:bg-emerald-400",
        secondary:
          "bg-zinc-800/80 text-zinc-100 border border-zinc-700/70 hover:bg-zinc-700/80 hover:border-zinc-600",
        outline:
          "border border-zinc-800 bg-zinc-900/40 text-zinc-300 hover:bg-zinc-800/70 hover:text-zinc-50 hover:border-zinc-700",
        ghost: "text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-100",
        destructive:
          "bg-red-500/10 text-red-400 border border-red-500/30 hover:bg-red-500/20 hover:text-red-300",
        danger: "bg-red-500 text-white font-semibold hover:bg-red-400",
        link: "h-auto px-0 text-emerald-400 hover:text-emerald-300 hover:underline underline-offset-2",
      },
      size: {
        default: "h-8 px-3",
        sm: "h-7 rounded px-2.5 text-[11px]",
        xs: "h-6 rounded px-2 text-[11px] gap-1 [&_svg]:size-3",
        lg: "h-9 px-4 text-[13px]",
        icon: "h-7 w-7 rounded",
        "icon-xs": "h-6 w-6 rounded [&_svg]:size-3",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
  loading?: boolean
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, loading = false, disabled, children, ...props }, ref) => {
    if (asChild) {
      return (
        <Slot className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props}>
          {children}
        </Slot>
      )
    }
    return (
      <button
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        {...props}
      >
        {loading && <Loader2 className="animate-spin" />}
        {children}
      </button>
    )
  }
)
Button.displayName = "Button"

export { buttonVariants }
