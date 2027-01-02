package com.tcnp.push

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.util.Log
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener

/**
 * Catches a tapped alert as Android hands it to TCNP. That can be before TCNP's
 * screens exist: Android ends the app in the background, and a tap then brings
 * it back and delivers the alert at once.
 */
class TcnpPushPackage : Package {
  // `activityContext` is the activity while it is still being made. Asking it
  // for anything at that moment stops TCNP from opening, so it is left alone.
  override fun createReactActivityLifecycleListeners(activityContext: Context?): List<ReactActivityLifecycleListener> =
    listOf(TapListener())
}

private class TapListener : ReactActivityLifecycleListener {
  private var app: Context? = null

  override fun onCreate(activity: Activity?, savedInstanceState: Bundle?) {
    taken(true) { app = activity?.applicationContext ?: app; activity?.intent }
  }

  override fun onNewIntent(intent: Intent?): Boolean {
    taken(false) { intent }
    return false
  }

  // Trouble with one tap must never stop TCNP from opening.
  private fun taken(started: Boolean, read: () -> Intent?) {
    try {
      val intent = read()
      val context = app
      Log.i("TcnpPush", "Intent: started=$started given=${intent != null} ready=${context != null}")
      PushAlerts.tapped(context ?: return, intent ?: return, started)
    } catch (error: RuntimeException) { Log.w("TcnpPush", "Tap not read: ${error.javaClass.simpleName}") }
  }
}
