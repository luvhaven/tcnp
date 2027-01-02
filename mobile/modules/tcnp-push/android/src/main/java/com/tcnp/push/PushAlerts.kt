package com.tcnp.push

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import org.json.JSONObject

/** TCNP's alerts in the phone's tray. */
internal object PushAlerts {
  const val EXTRA_URL = "tcnp.alert.url"
  const val EXTRA_ID = "tcnp.alert.id"
  /** Tells one tap from another: Android can hand an old one over again. */
  const val EXTRA_AT = "tcnp.alert.at"
  private const val EXTRA_HEARD = "tcnp.alert.heard"
  /** How long a chat room's alert stays quiet after it was heard. */
  private const val ROOM_QUIET_MS = 10 * 60_000L
  private const val URGENT = "tcnp-emergency"
  private const val NORMAL = "tcnp-updates"
  private const val BRAND = 0xFFF26522.toInt()

  /** Set while TCNP's screens exist: whether a page is in front and listening, and how to tell it. */
  @Volatile var screen: Screen? = null
  interface Screen { fun inFront(): Boolean; fun arrived(id: String); fun opened() }

  /** The tapped alert not yet handed to the page. */
  @Volatile private var opened: Map<String, String>? = null

  /**
   * An intent that reached TCNP: kept if it is an alert's tap not seen before.
   * `started`: it is the one TCNP was started with. Android hands the last tap
   * over again when it brings TCNP back from the list of recent apps, even days
   * later, and one tap opens once. A tap on the running app is always a new one,
   * and is remembered so that it is not opened again that way.
   */
  fun tapped(context: Context, intent: Intent, started: Boolean) {
    val url = intent.getStringExtra(EXTRA_URL)?.takeIf { it.isNotEmpty() } ?: return
    val fresh = PushStore(context).addHandled(intent.getLongExtra(EXTRA_AT, 0L))
    // No address or wording here: which path a tap took, for a fault report.
    Log.i("TcnpPush", "Tap: started=$started fresh=$fresh flags=${Integer.toHexString(intent.flags)}")
    if (started && !fresh) return
    opened = mapOf("url" to url, "id" to (intent.getStringExtra(EXTRA_ID) ?: ""))
    screen?.opened()
  }

  /** Hands the tapped alert over, once. */
  fun takeOpened(): Map<String, String>? {
    val value = opened
    opened = null
    return value
  }

  /** The two kinds the officer finds in the phone's own settings for TCNP. */
  fun prepareChannels(context: Context) {
    if (Build.VERSION.SDK_INT < 26) return
    val manager = context.getSystemService(NotificationManager::class.java)
    manager.createNotificationChannel(NotificationChannel(URGENT, "Emergencies", NotificationManager.IMPORTANCE_HIGH).apply {
      description = "Broken Arrow"
      enableVibration(true); vibrationPattern = longArrayOf(0, 200, 100, 200, 100, 400)
      enableLights(true)
    })
    manager.createNotificationChannel(NotificationChannel(NORMAL, "Missions, journeys and chat", NotificationManager.IMPORTANCE_HIGH).apply {
      enableVibration(true); vibrationPattern = longArrayOf(0, 200, 100, 200)
      enableLights(true)
    })
  }

  /** When the alert now in the tray under this tag was last heard; 0 when there is none. */
  private fun lastHeard(context: Context, tag: String): Long = try {
    context.getSystemService(NotificationManager::class.java).activeNotifications
      .firstOrNull { it.tag == tag }?.notification?.extras?.getLong(EXTRA_HEARD) ?: 0L
  } catch (_: RuntimeException) { 0L }

  fun show(context: Context, message: JSONObject, quiet: Boolean) {
    val manager = NotificationManagerCompat.from(context)
    if (!manager.areNotificationsEnabled()) return
    prepareChannels(context)

    val critical = message.optBoolean("critical")
    val test = message.optBoolean("test")
    val id = message.optString("notificationId")
    val tag = message.optString("tag").ifEmpty { "tcnp-${System.currentTimeMillis()}" }
    val title = message.optString("title").ifBlank { "TCNP" }.take(80)
    val body = message.optString("body").ifBlank { "You have a new update. Open TCNP to view it." }.take(300)
    // In front, TCNP's own banner has the sound; the test must still be heard.
    val inFront = screen?.inFront() == true
    // A chat room's messages share one alert: the first is heard, those of the
    // next minutes only update it. In front the chat itself shows them.
    val room = message.optBoolean("room")
    if (room && inFront) return
    val now = System.currentTimeMillis()
    val silent = !test && (inFront || (quiet && !critical))
    val heard = if (room) lastHeard(context, tag) else 0L
    val recent = now - heard in 0 until ROOM_QUIET_MS

    val open = (context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
      .putExtra(EXTRA_URL, message.optString("url")).putExtra(EXTRA_ID, id).putExtra(EXTRA_AT, now)
    val notification = NotificationCompat.Builder(context, if (critical) URGENT else NORMAL)
      .setSmallIcon(R.drawable.tcnp_notification).setColor(BRAND)
      .setContentTitle(title).setContentText(body).setStyle(NotificationCompat.BigTextStyle().bigText(body))
      .setContentIntent(PendingIntent.getActivity(context, tag.hashCode(), open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
      .setAutoCancel(true).setShowWhen(true).setWhen(now)
      .setCategory(NotificationCompat.CATEGORY_MESSAGE)
      .setPriority(if (critical) NotificationCompat.PRIORITY_MAX else NotificationCompat.PRIORITY_HIGH)
      .setDefaults(NotificationCompat.DEFAULT_ALL)
      .setOnlyAlertOnce(room && recent)
      .setSilent(silent)
      .addExtras(Bundle().apply { putLong(EXTRA_HEARD, if (silent || recent) heard else now) })
      .build()
    try { manager.notify(tag, 0, notification) } catch (_: SecurityException) { return }
    if (inFront && !test && id.isNotEmpty()) screen?.arrived(id)
  }
}
