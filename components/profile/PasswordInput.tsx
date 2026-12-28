'use client'

import * as React from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { Input, type InputProps } from '@/components/ui/input'
import { cn } from '@/lib/utils'

/** A password with a button that shows it. `name` is what the button calls it: "Show new password". */
export const PasswordInput = React.forwardRef<HTMLInputElement, Omit<InputProps, 'type'> & { name?: string }>(
  ({ name = 'password', className, id, ...props }, ref) => {
    const [visible, setVisible] = React.useState(false)
    const Icon = visible ? EyeOff : Eye
    return (
      <div className="relative">
        <Input ref={ref} id={id} type={visible ? 'text' : 'password'} className={cn('pr-14', className)} {...props} />
        <button
          type="button"
          onClick={() => setVisible(shown => !shown)}
          aria-label={`${visible ? 'Hide' : 'Show'} ${name}`}
          aria-pressed={visible}
          aria-controls={id}
          className="absolute right-1 top-1/2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-md text-foreground focus-visible:outline-offset-[-3px]"
        >
          <Icon className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
    )
  },
)
PasswordInput.displayName = 'PasswordInput'
