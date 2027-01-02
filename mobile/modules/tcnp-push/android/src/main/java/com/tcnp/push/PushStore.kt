package com.tcnp.push

import android.content.Context
import java.util.UUID

/**
 * What this phone keeps about its push address, in the app's own storage. Read
 * without the app running: a push can be what starts it.
 */
internal class PushStore(context: Context) {
  private val prefs = context.getSharedPreferences("tcnp_push", Context.MODE_PRIVATE)

  /** Names one registration. Another is taken after unsubscribing, so nothing sent to the old one is shown. */
  val channel: String? get() = prefs.getString("channel", null)
  val endpoint: String? get() = prefs.getString("endpoint", null)
  val serverKey: String? get() = prefs.getString("serverKey", null)
  /** The officer this phone alerts; another officer's update is not shown. */
  val owner: String? get() = prefs.getString("owner", null)
  /** The officer switched both sound and vibration off in TCNP. */
  val quiet: Boolean get() = prefs.getBoolean("quiet", false)

  /** The taps already opened, newest last (PushAlerts.EXTRA_AT). */
  val handled: List<Long> get() = (prefs.getString("taps", null) ?: "").split(',').mapNotNull { it.toLongOrNull() }

  fun keys(): PushKeys? {
    val privateKey = prefs.getString("private", null) ?: return null
    val publicKey = prefs.getString("public", null) ?: return null
    val auth = prefs.getString("auth", null) ?: return null
    return PushKeys(privateKey, publicKey, auth)
  }

  /** Starts a registration for this server key, keeping the current one when it fits. */
  @Synchronized
  fun begin(key: String): String {
    val current = channel
    if (current != null && serverKey == key && keys() != null) return current
    val keys = PushKeys.generate()
    val next = UUID.randomUUID().toString()
    prefs.edit().remove("endpoint").putString("channel", next).putString("serverKey", key)
      .putString("private", keys.privateKey).putString("public", keys.publicKey).putString("auth", keys.auth).commit()
    return next
  }

  fun saveEndpoint(value: String?) = prefs.edit().apply { if (value == null) remove("endpoint") else putString("endpoint", value) }.apply()
  fun saveOwner(value: String?) = prefs.edit().apply { if (value == null) remove("owner") else putString("owner", value) }.apply()
  fun saveQuiet(value: Boolean) = prefs.edit().putBoolean("quiet", value).apply()

  /** Remembers a tap as opened. False when it already was. */
  @Synchronized
  fun addHandled(value: Long): Boolean {
    val known = handled
    if (value in known) return false
    prefs.edit().putString("taps", (known + value).takeLast(TAPS_KEPT).joinToString(",")).commit()
    return true
  }

  @Synchronized
  fun clear() {
    val keepQuiet = quiet
    val keepTaps = prefs.getString("taps", null)
    prefs.edit().clear().putBoolean("quiet", keepQuiet).apply { if (keepTaps != null) putString("taps", keepTaps) }.commit()
  }

  private companion object { const val TAPS_KEPT = 24 }
}
