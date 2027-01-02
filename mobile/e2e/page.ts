// The stand-in page: TCNP's real push code, driven by the test.
import { closeDeviceNotifications, devicePushConnected, disconnectDevicePush, enableDevicePush, resumeDevicePush, sendDeviceNotificationTest } from '@/lib/device-push'
import { hasNativeAlerts, onNativeAlertArrived, onNativeAlertOpened } from '@/lib/native-shell'

const log = (text: string) => fetch('/log', { method: 'POST', body: text })
const actions: Record<string, () => Promise<unknown>> = {
  enable: () => enableDevicePush(),
  resume: async () => { if (!await resumeDevicePush()) throw new Error('not resumed') },
  test: () => sendDeviceNotificationTest(),
  connected: async () => { if (!await devicePushConnected()) throw new Error('not connected') },
  close: () => closeDeviceNotifications(['tcnp-behind']),
  tidy: () => closeDeviceNotifications(['tcnp-front', 'tcnp-front-after', 'tcnp-device-test', 'tcnp-behind', 'tcnp-room']),
  signOut: () => disconnectDevicePush(false),
}

void (async () => {
  await log(`start native=${hasNativeAlerts()}`)
  onNativeAlertOpened(alert => { void log(`opened ${alert.id} ${alert.url}`) })
  onNativeAlertArrived(id => { void log(`arrived ${id}`) })
  for (;;) {
    const action = await fetch('/next').then(response => response.text(), () => '')
    if (actions[action]) await actions[action]().then(() => log(`${action} done`), error => log(`${action} failed: ${error?.message}`))
    await new Promise(resolve => setTimeout(resolve, 300))
  }
})()
