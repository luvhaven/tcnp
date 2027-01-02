package com.tcnp.push

import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationManagerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** What the app's own code can ask of the phone's push (mobile/src/alerts.ts). */
class TcnpPushModule : Module() {
  private val context: Context get() = (appContext.reactContext ?: throw Exceptions.ReactContextLost()).applicationContext
  private var tapped: Map<String, String>? = null
  /** A signed-in page is up, so an alert arriving in front is shown and heard there. */
  @Volatile private var listening = false

  private val screen = object : PushAlerts.Screen {
    override fun inFront() = listening && (appContext.currentActivity as? LifecycleOwner)?.lifecycle?.currentState?.isAtLeast(Lifecycle.State.RESUMED) == true
    override fun arrived(id: String) { sendEvent("arrived", mapOf("id" to id)) }
  }

  override fun definition() = ModuleDefinition {
    Name("TcnpPush")
    Events("opened", "arrived")

    OnCreate { PushAlerts.screen = screen }
    OnDestroy { if (PushAlerts.screen === screen) PushAlerts.screen = null }

    // A tap while TCNP is running. One that started it is in the activity itself.
    OnNewIntent { intent ->
      read(intent)?.let { tapped = it; sendEvent("opened", emptyMap<String, Any>()) }
    }

    Function("allowed") { NotificationManagerCompat.from(context).areNotificationsEnabled() }
    Function("prepare") { PushAlerts.prepareChannels(context) }
    Function("current") { current() }

    AsyncFunction("subscribe") { serverKey: String, promise: Promise ->
      PushRegistration.register(context, serverKey) { endpoint ->
        // No answer, as on a bad line: an address this phone already has still works.
        val device = current()
        if (endpoint != null || device != null) promise.resolve(device)
        else promise.reject(CodedException("ERR_PUSH", "No push address.", null))
      }
    }
    AsyncFunction("unsubscribe") { PushRegistration.unregister(context) }

    Function("setOwner") { owner: String? -> PushStore(context).saveOwner(owner) }
    Function("setQuiet") { quiet: Boolean -> PushStore(context).saveQuiet(quiet) }

    Function("setListening") { value: Boolean -> listening = value }

    Function("close") { tags: List<String> ->
      val manager = NotificationManagerCompat.from(context)
      tags.forEach { manager.cancel(it, 0) }
    }
    Function("closeAll") { NotificationManagerCompat.from(context).cancelAll() }

    /** The alert whose tap opened TCNP, once. */
    Function("takeOpened") {
      val fresh = tapped
      tapped = null
      val intent = appContext.currentActivity?.intent
      // Reopened from the list of recent apps, Android hands over an old tap again.
      // So it does from the icon, after ending TCNP in the background: one tap opens once.
      val first = intent?.let { read(it) }?.takeIf {
        val store = PushStore(context)
        val at = intent.getLongExtra(PushAlerts.EXTRA_AT, 0L)
        val again = at == store.handled
        store.saveHandled(at)
        !again && intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0
      }
      intent?.removeExtra(PushAlerts.EXTRA_URL)
      fresh ?: first
    }
  }

  private fun current(): Map<String, Any>? {
    val store = PushStore(context)
    val endpoint = store.endpoint ?: return null
    val keys = store.keys() ?: return null
    return mapOf("endpoint" to endpoint, "keys" to mapOf("p256dh" to keys.publicKey, "auth" to keys.auth))
  }

  private fun read(intent: Intent): Map<String, String>? {
    val url = intent.getStringExtra(PushAlerts.EXTRA_URL)?.takeIf { it.isNotEmpty() } ?: return null
    return mapOf("url" to url, "id" to (intent.getStringExtra(PushAlerts.EXTRA_ID) ?: ""))
  }
}
