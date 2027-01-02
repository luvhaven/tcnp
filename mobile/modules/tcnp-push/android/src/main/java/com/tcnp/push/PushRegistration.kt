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
  private const val WAIT_MS = 20_000L

  private val main = Handler(Looper.getMainLooper())
  private var waiting: MutableList<(String?) -> Unit> = mutableListOf()

  /** Calls back once, with the address or with null. */
  fun register(context: Context, serverKey: String, done: (String?) -> Unit) {
    val channel = PushStore(context).begin(serverKey)
    main.post {
      var open = true
      val once = { endpoint: String? -> if (open) { open = false; done(endpoint) } }
      waiting.add(once)
      main.postDelayed({ waiting.remove(once); once(null) }, WAIT_MS)
      send(context, Intent(REGISTER).putExtra("token", channel).putExtra("vapid", serverKey))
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
