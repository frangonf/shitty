package com.frangonf.shitty

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.util.Log
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle

/** Keeps the process available to live SSH sessions and exposes a return shortcut. */
class SessionIndicatorService : Service() {
    companion object {
        private const val CHANNEL = "ssh-sessions"
        private const val NOTIFICATION_ID = 1

        // Activity, plugin and service callbacks all update this on the main thread.
        private val sessions = mutableSetOf<Long>()
        private var service: SessionIndicatorService? = null
        private var starting = false
        private var latest: Pair<Long, Int>? = null

        internal fun report(activity: MainActivity, id: Long, notice: String) {
            if (id !in sessions || activity.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) return
            val label = when (notice) {
                "command" -> R.string.session_command_finished
                "agent" -> R.string.session_agent_finished
                "question" -> R.string.session_agent_question
                else -> return
            }
            if (latest == (id to label)) return
            latest = id to label
            refreshNotification()
        }

        internal val hasSessions: Boolean get() = sessions.isNotEmpty()

        internal fun setActive(activity: MainActivity, id: Long, active: Boolean) {
            if (active && (activity.isFinishing || activity.isDestroyed)) return
            val changed = if (active) sessions.add(id) else sessions.remove(id)
            if (!active && latest?.first == id) latest = null
            if (changed) sync(activity)
        }

        internal fun sync(activity: MainActivity) {
            if (activity.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) latest = null
            activity.setSessionIndicatorActive(hasSessions)
            if (!hasSessions) {
                stop()
                return
            }

            refreshNotification()
            if (!activity.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) return
            if (service == null && !starting) {
                try {
                    ContextCompat.startForegroundService(
                        activity,
                        Intent(activity, SessionIndicatorService::class.java),
                    )
                    starting = true
                } catch (_: IllegalStateException) {
                    // A connection can finish opening as the activity backgrounds.
                    // Retry when the activity is visible again.
                    Log.d("SessionIndicator", "Foreground service start deferred")
                }
            }
            activity.requestSessionNotificationPermission()
        }

        internal fun refreshNotification() {
            service?.let {
                val manager = it.getSystemService(NotificationManager::class.java)
                if (manager.areNotificationsEnabled()) {
                    manager.notify(NOTIFICATION_ID, it.notification(sessions.size))
                }
            }
        }

        internal fun clear() {
            latest = null
            sessions.clear()
            starting = false
            stop()
        }

        private fun stop() {
            val instance = service ?: return
            service = null
            instance.stopForeground(STOP_FOREGROUND_REMOVE)
            instance.stopSelf()
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        starting = false
        service = this
        val notice = notification(sessions.size)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(NOTIFICATION_ID, notice, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(NOTIFICATION_ID, notice)
        }
        // The last session can close before Android delivers the service start.
        if (!hasSessions) stop()
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        if (service === this) service = null
        super.onDestroy()
    }

    @Suppress("DEPRECATION")
    private fun notification(count: Int): Notification {
        val manager = getSystemService(NotificationManager::class.java)
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            manager.createNotificationChannel(NotificationChannel(
                CHANNEL,
                getString(R.string.session_notification_channel),
                NotificationManager.IMPORTANCE_LOW,
            ))
            Notification.Builder(this, CHANNEL)
        } else {
            Notification.Builder(this).setPriority(Notification.PRIORITY_LOW)
        }
        val open = Intent(this, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val shortcut = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
        }
        return builder
            .setSmallIcon(R.drawable.shitty_status_icon)
            .setContentTitle(getString(R.string.app_name))
            .setContentText(latest?.let { getString(it.second) }
                ?: resources.getQuantityString(R.plurals.active_ssh_sessions, count, count))
            .setContentIntent(shortcut)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setCategory(Notification.CATEGORY_SERVICE)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .build()
    }
}
