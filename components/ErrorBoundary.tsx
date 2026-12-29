'use client'

import React from 'react'
import * as Sentry from '@sentry/nextjs'
import { reportError } from '@/lib/monitoring/report-error'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { AlertTriangle } from 'lucide-react'

interface ErrorBoundaryProps {
    children: React.ReactNode
    /** What to show instead. Pass null for an optional helper, so that its
     *  crash leaves nothing behind; leave it out for the page's own card. */
    fallback?: React.ReactNode
    /** Identifies which boundary caught the error in Sentry. */
    name?: string
}

interface ErrorBoundaryState {
    hasError: boolean
    error: Error | null
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
    constructor(props: ErrorBoundaryProps) {
        super(props)
        this.state = { hasError: false, error: null }
    }

    static getDerivedStateFromError(error: Error): ErrorBoundaryState {
        return { hasError: true, error }
    }

    componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
        console.error('Error boundary caught error:', error, errorInfo)

        // Without this the boundary swallows the crash: the user sees the
        // fallback card, recovers, and we never learn the error happened.
        reportError(error, {
            contexts: {
                react: { componentStack: errorInfo.componentStack },
            },
            tags: { boundary: this.props.name ?? 'ErrorBoundary' },
        })
    }

    render() {
        if (this.state.hasError) {
            if (this.props.fallback !== undefined) {
                return this.props.fallback
            }

            return (
                <div className="pointer-events-auto flex min-h-[60vh] w-full items-center justify-center p-4">
                    <Card className="max-w-md w-full">
                        <CardHeader>
                            <CardTitle className="flex items-center gap-2 text-destructive">
                                <AlertTriangle className="h-5 w-5" aria-hidden="true" />
                                Something went wrong
                            </CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-4">
                            <p className="text-sm text-muted-foreground">
                                This page stopped working. Refresh it to carry on.
                            </p>
                            <Button
                                onClick={() => {
                                    this.setState({ hasError: false, error: null })
                                    if (typeof window !== 'undefined') {
                                        window.location.reload()
                                    }
                                }}
                                className="w-full"
                            >
                                Refresh page
                            </Button>
                        </CardContent>
                    </Card>
                </div>
            )
        }

        return this.props.children
    }
}
