"use client"

import { ErrorBoundary } from "@/components/ErrorBoundary"
import { AuthProvider } from "@/components/providers/AuthProvider"
import { ThemeProvider, useTheme } from "@/components/theme/ThemeProvider"
import { ConfirmProvider } from "@/components/providers/ConfirmProvider"
import { CelebrateProvider } from "@/components/providers/CelebrateProvider"
import QueryProvider from "@/components/providers/QueryProvider"
import { Toaster } from "sonner"
import { useIsClient } from "@/hooks/useIsClient"

/** Sonner wired to the app theme — otherwise toasts stay light-styled in dark
 *  mode. closeButton lets users dismiss long-duration operational toasts.
 *
 *  top-center keeps toasts clear of the bottom tab bar and floating notices
 *  on phones; the offset clears the title and an open Broken Arrow under it
 *  (--strip-h holds the height of both, the notch included);
 *  visibleToasts 3 stops a burst of failures from burying the page. */
const TOAST_OFFSET = 'calc(max(var(--strip-h), var(--safe-top)) + 0.75rem)'
/** For a message that asks to stand at the bottom: above the tab bar and the pinned Broken Arrow button. */
const TOAST_FOOT = 'calc(var(--bottom-nav-h) + var(--pinned-h) + var(--safe-bottom) + 0.75rem)'

function ThemedToaster() {
    const { theme } = useTheme()
    return (
        <Toaster
            position="top-center"
            offset={{ top: TOAST_OFFSET, bottom: TOAST_FOOT }}
            mobileOffset={{ top: TOAST_OFFSET, bottom: TOAST_FOOT, left: '1rem', right: '1rem' }}
            visibleToasts={3}
            closeButton
            theme={theme === 'auto' ? 'system' : theme}
            // Black in both themes, with a lighter ground and an edge at night
            // (.route-toast in globals.css). The icon says how it went: a green
            // tick, amber for a warning, red for something that did not go through.
            className="route-toaster"
            toastOptions={{ className: 'route-toast', classNames: { icon: 'dark' } }}
        />
    )
}

export function SafeProviders({ children }: { children: React.ReactNode }) {
    const mounted = useIsClient()

    return (
        <ErrorBoundary>
            <ThemeProvider>
                {/* AuthProvider is critical, but we wrap it to prevent white-screen of death */}
                <ErrorBoundary>
                    <AuthProvider>
                        <QueryProvider>
                            <ConfirmProvider>
                                <CelebrateProvider>
                                    {children}
                                </CelebrateProvider>
                            </ConfirmProvider>
                        </QueryProvider>
                    </AuthProvider>
                </ErrorBoundary>

                {/* Toaster can sometimes cause hydration issues on iOS, wait for mount */}
                {mounted && (
                    <ErrorBoundary name="Toaster" fallback={null}>
                        <ThemedToaster />
                    </ErrorBoundary>
                )}
            </ThemeProvider>
        </ErrorBoundary>
    )
}
