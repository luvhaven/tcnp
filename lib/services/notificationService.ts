"use client"

import { playNotificationFeedback } from '@/lib/notification-feedback'
import { showSystemNotification } from '@/lib/services/system-notification'
import { devicePushConnected } from '@/lib/device-push'
import { isDesktopShell } from '@/lib/native-shell'

/** How long the saving of an inbox copy may take before this device alerts by itself. */
const INBOX_WAIT_MS = 5_000

/** Whether the inbox copy was saved. No answer in time counts as not saved: twice is better than never. */
async function savedInTime(saving: boolean | Promise<boolean>): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), INBOX_WAIT_MS) })
    try { return await Promise.race([saving, late]) } catch { return false } finally { clearTimeout(timer) }
}

/**
 * Notification Service
 * Microsoft Teams-like notification system with sound and vibration
 * Audio is routed through the global AudioManager singleton so that
 * the mute button in BrokenArrowAlert silences everything.
 */

export class NotificationService {
    private static instance: NotificationService
    private permission: NotificationPermission = 'default'

    private constructor() {
        // `window` existing does not imply `Notification` does. iOS Safari
        // exposes the Notification API only to installed PWAs, so in a normal
        // tab this reads an undeclared global and throws a ReferenceError.
        // Because the singleton below is built at module scope, that throw
        // happens on IMPORT — taking down every route that pulls this in
        // (chat, my-operations, my-assignments, the permission banner) via
        // the error boundary, long before anything renders.
        if (typeof window !== 'undefined' && 'Notification' in window) {
            this.permission = Notification.permission
        }
    }

    static getInstance(): NotificationService {
        if (!NotificationService.instance) {
            NotificationService.instance = new NotificationService()
        }
        return NotificationService.instance
    }

    /**
     * Request notification permission from user
     */
    async requestPermission(): Promise<boolean> {
        if (typeof window === 'undefined' || !('Notification' in window)) {
            return false
        }

        if (this.permission === 'granted') {
            return true
        }

        try {
            const permission = await Notification.requestPermission()
            this.permission = permission
            return permission === 'granted'
        } catch (error) {
            console.error('Error requesting notification permission:', error)
            return false
        }
    }

    /**
     * Show browser notification with sound and vibration
     */
    async showNotification(options: {
        title: string
        body: string
        icon?: string
        tag?: string
        data?: any
        requireInteraction?: boolean
        silent?: boolean
        /**
         * The same news is also saved to the officer's inbox, which alerts a
         * connected phone (by push) and the desktop program by itself. There
         * this one is left out, or the officer is told twice. A promise says
         * whether the saving worked: when it did not, or takes too long, this
         * one is shown.
         */
        alsoInInbox?: boolean | Promise<boolean>
    }) {
        // Never prompt from here: these calls come from realtime events, not user
        // gestures. NotificationPermissionBanner asks for permission instead.
        if (typeof window === 'undefined') return
        const foreground = !document.hidden && document.hasFocus()

        // Sound and vibration belong to the event, not to whether the device
        // allows system notifications: an officer looking at the app is still
        // told. The chime respects the App sounds switch; vibration does not.
        if (foreground && !options.silent) playNotificationFeedback()

        if (!('Notification' in window) || Notification.permission !== 'granted') {
            return
        }

        if (options.alsoInInbox && (isDesktopShell() || await devicePushConnected()) && await savedInTime(options.alsoInInbox)) return

        // Goes through the service worker where available; `new Notification()`
        // throws on Android Chrome.
        await showSystemNotification(options.title, {
            body: options.body,
            icon: options.icon || '/tcnp_logo.png',
            badge: '/tcnp_logo.png',
            tag: options.tag,
            data: options.data,
            requireInteraction: options.requireInteraction || false,
            silent: foreground || options.silent || false,
        })
    }

    /**
     * Show notification for new chat message
     */
    async notifyNewMessage(sender: string, message: string, isPrivate: boolean = false) {
        await this.showNotification({
            title: isPrivate ? `🔒 Private message from ${sender}` : `💬 ${sender}`,
            body: message,
            tag: 'chat-message',
            requireInteraction: isPrivate,
        })
    }

    /**
     * Show notification for journey status update
     */
    async notifyJourneyUpdate(papaName: string, status: string) {
        await this.showNotification({
            title: `🚗 Journey Update: ${papaName}`,
            body: `Status changed to: ${status}`,
            tag: 'journey-update',
        })
    }

    /**
     * Show notification for assignment
     */
    async notifyAssignment(title: string, details: string) {
        await this.showNotification({
            title: `📋 New Assignment: ${title}`,
            body: details,
            tag: 'assignment',
            requireInteraction: true,
        })
    }

    /**
     * Show notification for emergency/broken arrow.
     * Audio is intentionally NOT started here — BrokenArrowAlert owns the alarm loop
     * via AudioManager so that a single mute button silences everything.
     */
    async notifyEmergency(message: string) {
        await this.showNotification({
            title: '🚨 EMERGENCY ALERT',
            body: message,
            tag: 'emergency',
            requireInteraction: true,
            silent: true, // BrokenArrowAlert handles audio via AudioManager
        })
    }
}

// Export singleton instance
export const notificationService = NotificationService.getInstance()
