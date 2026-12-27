"use client"

import React, { createContext, useContext, useId, useRef, useState, useCallback, ReactNode } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

export type ConfirmOptions = {
  title?: string
  message: string
  confirmText?: string
  cancelText?: string
  variant?: "default" | "dark" | "destructive" | "outline" | "secondary" | "ghost" | "link"
  requireInput?: string
}

export type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>

const ConfirmContext = createContext<ConfirmFn>(() => Promise.resolve(false))

/**
 * One "are you sure?" for the whole app. It answers the moment a button is
 * pressed: it used to play a one-second bin animation that said "Deleting…"
 * first, before anything had been sent, and on actions that delete nothing.
 * The caller shows the progress and the result.
 */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const [options, setOptions] = useState<ConfirmOptions | null>(null)
  const [inputText, setInputText] = useState("")
  const answer = useRef<((value: boolean) => void) | null>(null)
  const messageId = useId()
  const inputId = useId()

  const settle = useCallback((value: boolean) => {
    setOpen(false)
    answer.current?.(value)
    answer.current = null
  }, [])

  const confirm = useCallback((opts: ConfirmOptions) => {
    // A second question replaces the first, which counts as "no".
    answer.current?.(false)
    setOptions(opts)
    setInputText("")
    setOpen(true)
    return new Promise<boolean>((resolve) => { answer.current = resolve })
  }, [])

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <Dialog open={open} onOpenChange={(isOpen) => { if (!isOpen) settle(false) }}>
        <DialogContent className="sm:max-w-[425px]" aria-describedby={messageId}>
          <DialogHeader>
            <DialogTitle>{options?.title || "Confirm Action"}</DialogTitle>
            {/* Plain div, not DialogDescription — DialogDescription renders a <p>,
                and this content includes <div>/<p> children, which is invalid
                HTML nesting (React hydration error). Same visual styling. */}
            <div className="space-y-4 py-2 text-body text-muted-foreground">
              <div id={messageId}>{options?.message}</div>
              {options?.requireInput && (
                <div className="mt-4 space-y-1.5">
                  <label htmlFor={inputId} className="block text-body text-foreground">
                    Please type <strong>{options.requireInput}</strong> to confirm.
                  </label>
                  <Input
                    id={inputId}
                    type="text"
                    value={inputText}
                    onChange={(e) => setInputText(e.target.value)}
                    placeholder={options.requireInput}
                    autoComplete="off"
                  />
                </div>
              )}
            </div>
          </DialogHeader>
          <DialogFooter className="mt-4">
            <Button variant="outline" onClick={() => settle(false)}>
              {options?.cancelText || "Cancel"}
            </Button>
            <Button
              variant={options?.variant || "default"}
              onClick={() => settle(true)}
              disabled={!!options?.requireInput && inputText !== options.requireInput}
            >
              {options?.confirmText || "Confirm"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </ConfirmContext.Provider>
  )
}

export const useConfirm = () => {
  const context = useContext(ConfirmContext)
  if (!context) {
    throw new Error("useConfirm must be used within a ConfirmProvider")
  }
  return context
}
