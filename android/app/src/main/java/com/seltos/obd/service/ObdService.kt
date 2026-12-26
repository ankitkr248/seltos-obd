package com.seltos.obd.service

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.seltos.obd.Connection
import com.seltos.obd.LiveState
import com.seltos.obd.MainActivity
import com.seltos.obd.R
import com.seltos.obd.app
import com.seltos.obd.canUseBluetooth
import com.seltos.obd.has
import com.seltos.obd.obd.AlertEvent
import com.seltos.obd.obd.SessionStatus
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import java.util.Locale

/** Keeps recording with the screen off. Runs while the engine is connected or trying to connect. */
class ObdService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var wakeLock: PowerManager.WakeLock? = null
    private var gps: LocationListener? = null
    private var lastStart = 0

    override fun onBind(intent: Intent?) = null

    override fun onCreate() {
        super.onCreate()
        // Without it the CPU sleeps with the screen, and readings stop.
        @SuppressLint("WakelockTimeout") // released in onDestroy; the engine stops the service by itself
        wakeLock = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "seltos-obd:recording").apply { acquire() }
        scope.launch {
            // begin() marks the engine active just after starting this service.
            delay(1500)
            app.engine.connection.collect { if (!it.active) stopSelf(lastStart) } // not when a newer start is on its way
        }
        scope.launch {
            while (true) {
                delay(2000)
                getSystemService(NotificationManager::class.java).notify(ID, notification(app.engine.connection.value, app.engine.tracker.state.value))
            }
        }
        scope.launch {
            app.engine.connection.map { it.live && !it.simulated }.distinctUntilChanged().collect { if (it) startGps() else stopGps() }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        lastStart = startId
        val location = Build.VERSION.SDK_INT >= 29 && wantsGps()
        var type = 0
        if (Build.VERSION.SDK_INT >= 29) type = ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE
        val n = notification(app.engine.connection.value, app.engine.tracker.state.value)
        try {
            ServiceCompat.startForeground(this, ID, n, if (location) type or ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION else type)
        } catch (e: RuntimeException) {
            // Restarted by Android in the background: location is not allowed there, the adapter is.
            app.log.info("service start: $e")
            try {
                ServiceCompat.startForeground(this, ID, n, type)
            } catch (e2: RuntimeException) {
                app.log.info("service cannot run: $e2")
                stopSelf()
                return START_NOT_STICKY
            }
        }
        // No intent: Android killed the app while recording and brought the service back.
        if (intent == null) app.engine.autoConnect()
        return START_STICKY
    }

    private fun wantsGps() = app.store.device.value.recordLocation && has(Manifest.permission.ACCESS_FINE_LOCATION)

    @SuppressLint("MissingPermission")
    private fun startGps() {
        if (gps != null || !wantsGps()) return
        val manager = getSystemService(LocationManager::class.java)
        if (LocationManager.GPS_PROVIDER !in manager.allProviders) return
        val listener = object : LocationListener {
            override fun onLocationChanged(l: android.location.Location) {
                if (!l.hasAccuracy() || l.accuracy <= 30) app.engine.onLocation(l.latitude, l.longitude)
            }

            // Needed below Android 11, where these have no default.
            override fun onProviderEnabled(provider: String) {}
            override fun onProviderDisabled(provider: String) {}

            // Android 9 and older.
            @Suppress("OVERRIDE_DEPRECATION")
            override fun onStatusChanged(provider: String?, status: Int, extras: android.os.Bundle?) {}
        }
        gps = listener
        manager.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000, 0f, listener, Looper.getMainLooper())
    }

    private fun stopGps() {
        gps?.let { getSystemService(LocationManager::class.java).removeUpdates(it) }
        gps = null
    }

    private fun notification(c: Connection, live: LiveState): Notification {
        val trip = live.trip
        val title = when (c.status) {
            SessionStatus.LIVE -> if (trip != null) "Recording trip" else "Connected, waiting for the engine"
            SessionStatus.IGNITION_OFF -> "Ignition off, waiting"
            SessionStatus.RECOVERING -> "Reconnecting to the adapter"
            else -> "Connecting to the adapter"
        }
        val text = if (trip != null) String.format(Locale.US, "%.1f km · %.0f km/h", trip.distanceKm, live.snapshot?.speed ?: 0.0) else c.message.orEmpty()
        return NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(if (c.simulated) "$title (simulated)" else title)
            .setContentText(text)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(openApp(this))
            .build()
    }

    override fun onDestroy() {
        stopGps()
        scope.cancel()
        wakeLock?.release()
        super.onDestroy()
    }

    companion object {
        const val CHANNEL = "recording"
        const val ALERTS = "alerts"
        private const val ID = 1

        /** Without the Bluetooth permission (simulator only) there is no service: recording needs the app on screen. */
        fun start(context: Context) {
            if (!context.canUseBluetooth()) return
            try {
                ContextCompat.startForegroundService(context, Intent(context, ObdService::class.java))
            } catch (e: IllegalStateException) {
                context.app.log.info("service not started: $e")
            }
        }

        private fun openApp(context: Context): PendingIntent = PendingIntent.getActivity(
            context, 0, Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE,
        )

        fun alert(context: Context, a: AlertEvent) {
            val n = NotificationCompat.Builder(context, ALERTS)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle(a.type.text)
                .setContentText(String.format(Locale.US, "%.1f %s", a.value, a.type.unit))
                .setAutoCancel(true)
                .setContentIntent(openApp(context))
                .build()
            // Without the notification permission this does nothing.
            context.getSystemService(NotificationManager::class.java).notify(100 + a.type.ordinal, n)
        }
    }
}
