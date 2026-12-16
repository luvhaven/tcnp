// Keep old root push subscriptions working until the device migrates to its dedicated worker.
importScripts('/notification-worker.js')

// Earlier versions kept a copy of the start page that could be empty. Nothing
// reads it any more; remove it from phones that still hold one.
self.addEventListener('activate', event => {
  event.waitUntil(caches.delete('start-url').catch(() => false))
})
