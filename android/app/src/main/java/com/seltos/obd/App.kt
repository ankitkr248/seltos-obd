package com.seltos.obd

import android.Manifest
import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.bluetooth.BluetoothManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat
import androidx.room.Room
import com.seltos.obd.data.ObdDb
import com.seltos.obd.data.SettingsStore
import com.seltos.obd.service.ObdService
import com.seltos.obd.transport.BluetoothSpp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob

class App : Application() {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    lateinit var db: ObdDb
        private set
    lateinit var store: SettingsStore
        private set
    lateinit var log: LogBook
        private set
    lateinit var engine: Engine
        private set

    override fun onCreate() {
        super.onCreate()
        Shared.load { name -> assets.open(name).bufferedReader().use { it.readText() } }
        db = Room.databaseBuilder(this, ObdDb::class.java, "seltos-obd.db").build()
        store = SettingsStore(getSharedPreferences("seltos-obd", Context.MODE_PRIVATE))
        log = LogBook(filesDir, scope)
        log.info("app started, Android ${Build.VERSION.RELEASE}, ${Build.MANUFACTURER} ${Build.MODEL}")
        getSystemService(NotificationManager::class.java).createNotificationChannels(
            listOf(
                NotificationChannel(ObdService.CHANNEL, "Recording", NotificationManager.IMPORTANCE_LOW),
                NotificationChannel(ObdService.ALERTS, "Car alerts", NotificationManager.IMPORTANCE_HIGH),
            ),
        )
        engine = Engine(
            db.dao(), store, log,
            openAdapter = { address, name, scope ->
                val adapter = getSystemService(BluetoothManager::class.java).adapter ?: error("This phone has no Bluetooth")
                BluetoothSpp(adapter.getRemoteDevice(address), name, scope)
            },
            startService = { ObdService.start(this) },
            notifyAlert = { ObdService.alert(this, it) },
        )
    }
}

val Context.app get() = applicationContext as App

fun Context.has(permission: String) = ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED

fun Context.canUseBluetooth() = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || has(Manifest.permission.BLUETOOTH_CONNECT)
