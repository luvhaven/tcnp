package com.tcnp.push

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Bundle
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener

/**
 * Catches a tapped alert as Android hands it to TCNP. That can be before TCNP's
 * screens exist: Android ends the app in the background, and a tap then brings
 * it back and delivers the alert at once.
 */
class TcnpPushPackage : Package {
  override fun createReactActivityLifecycleListeners(activityContext: Context?): List<ReactActivityLifecycleListener> =
    listOf(object : ReactActivityLifecycleListener {
      private var app: Context? = activityContext?.applicationContext

      override fun onCreate(activity: Activity?, savedInstanceState: Bundle?) {
        app = activity?.applicationContext ?: app
        taken(activity?.intent)
      }

      override fun onNewIntent(intent: Intent?): Boolean {
        taken(intent)
        return false
      }

      // Trouble with one tap must never stop TCNP from opening.
      private fun taken(intent: Intent?) {
        try { PushAlerts.tapped(app ?: return, intent ?: return) } catch (_: RuntimeException) {}
      }
    })
}
