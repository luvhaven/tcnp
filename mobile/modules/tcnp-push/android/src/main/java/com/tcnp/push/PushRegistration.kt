package com.tcnp.push

import android.app.BroadcastOptions
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.Looper

/** Asks the push library for this phone's address, and for its removal. */
internal object PushRegistration {
  private const val REGISTER = "org.unifiedpush.android.distributor.REGISTER"
  private const val UNREGISTER = "org.unifiedpush.android.distributor.UNREGISTER"
  private const val WAIT_MS = 25_000L
  /** Play services refuses for a moment on a weak line or a phone just switched on. */
  private val AGAIN_MS = longArrayOf(1_500, 4_000, 8_000)

  private val main = Handler(Looper.getMainLooper())
  private var waiting: MutableList<(String?) -> Unit> = mutableListOf()

  /** Calls back once, with the address or with null. */
  fun register(context: Context, serverKey: String, done: (String?) -> Unit) {
    val channel = PushStore(context).begin(serverKey)
    main.post {
      var open = true
      var tries = 0
      val finish = { endpoint: String? -> if (open) { open = false; done(endpoint) } }
      fun ask() {
        if (!open) return
        waiting.add { endpoint ->
          if (endpoint == null && tries < AGAIN_MS.size) main.postDelayed({ ask() }, AGAIN_MS[tries++]) else finish(endpoint)
        }
        send(context, Intent(REGISTER).putExtra("token", channel).putExtra("vapid", serverKey))
      }
      main.postDelayed({ finish(null) }, WAIT_MS)
      ask()
    }
  }

  fun settle(endpoint: String?) = main.post {
    val all = waiting
    waiting = mutableListOf()
    all.forEach { it(endpoint) }
  }

  fun unregister(context: Context) {
    val store = PushStore(context)
    val channel = store.channel
    store.clear()
    if (channel != null) send(context, Intent(UNREGISTER).putExtra("token", channel))
  }

  /** The library answers only requests that prove they come from this app. */
  private fun send(context: Context, intent: Intent) {
    intent.setPackage(context.packageName)
    if (Build.VERSION.SDK_INT >= 34) {
      context.sendBroadcast(intent, null, BroadcastOptions.makeBasic().setShareIdentityEnabled(true).toBundle())
    } else {
      intent.putExtra("pi", PendingIntent.getBroadcast(context, 0, Intent("com.tcnp.push.self").setPackage(context.packageName), PendingIntent.FLAG_IMMUTABLE))
      context.sendBroadcast(intent)
    }
  }
}
