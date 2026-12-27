'use client'

import { useEffect } from 'react'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { setDevAdminStatus } from '@/lib/utils/devLogger'

/** Console messages are shown to a dev_admin only. The role is already known, so nothing is asked. */
export function DevLoggerInit() {
    const role = useCurrentUser().data?.role
    useEffect(() => { if (role) setDevAdminStatus(role === 'dev_admin') }, [role])
    return null
}
