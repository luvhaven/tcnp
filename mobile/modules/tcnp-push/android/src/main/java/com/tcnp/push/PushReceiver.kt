package com.tcnp.push

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import org.json.JSONObject

/**
 * Shows an alert the moment it reaches the phone. It runs without TCNP's
 * screens: with the app closed, Android starts only this.
 */
class PushReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    // Trouble with one alert must never bring the app down.
    try { handle(context.applicationContext, intent) } catch (error: Exception) { Log.w("TcnpPush", "Push not handled: ${error.javaClass.simpleName}") }
  }

  private fun handle(context: Context, intent: Intent) {
    val store = PushStore(context)
    val channel = store.channel ?: return
    if (intent.getStringExtra("token") != channel) return
    when (intent.action) {
      "org.unifiedpush.android.connector.NEW_ENDPOINT" -> {
        val endpoint = intent.getStringExtra("endpoint") ?: return
        store.saveEndpoint(endpoint)
        PushRegistration.settle(endpoint)
      }
      "org.unifiedpush.android.connector.REGISTRATION_FAILED" -> PushRegistration.settle(null)
      "org.unifiedpush.android.connector.UNREGISTERED" -> store.saveEndpoint(null)
      "org.unifiedpush.android.connector.MESSAGE" -> {
        val sealed = intent.getByteArrayExtra("bytesMessage") ?: return
        val message = JSONObject((store.keys() ?: return).open(sealed))
        // A shared phone: an update for an officer who is not signed in here.
        if (store.owner == null || message.optString("targetUserId") != store.owner) return
        PushAlerts.show(context, message, store.quiet)
      }
    }
  }
}
