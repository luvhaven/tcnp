'use client'

import React from 'react'
import * as Sentry from '@sentry/nextjs'
import { reportError } from '@/lib/monitoring/report-error'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { RoadMessage } from '@/components/route/EmptyRoad'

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
                <Card className="pointer-events-auto w-full">
                    <RoadMessage
                        state="failed"
                        className="py-10 nav:py-16"
                        title="Something went wrong"
                        action={
                            <Button
                                variant="dark"
                                onClick={() => {
                                    this.setState({ hasError: false, error: null })
                                    if (typeof window !== 'undefined') {
                                        window.location.reload()
                                    }
                                }}
                            >
                                Refresh page
                            </Button>
                        }
                    >
                        <p>This page stopped working. Refresh it to carry on.</p>
                        <p>Reports saved on this phone are kept.</p>
                    </RoadMessage>
                </Card>
            )
        }

        return this.props.children
    }
}
