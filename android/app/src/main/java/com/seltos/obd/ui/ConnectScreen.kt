package com.seltos.obd.ui

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.content.ActivityNotFoundException
import android.content.Intent
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Bluetooth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.seltos.obd.App
import com.seltos.obd.canUseBluetooth
import com.seltos.obd.obd.NOT_COMPATIBLE
import com.seltos.obd.obd.maskVin
import com.seltos.obd.transport.Scenario

private data class Paired(val name: String, val address: String)

private val OBD_NAME = Regex("obd|elm|vlink|v-link|vgate|icar|veepeak|carista|scan", RegexOption.IGNORE_CASE)

@SuppressLint("MissingPermission")
private fun paired(adapter: BluetoothAdapter?): List<Paired> = try {
    adapter?.bondedDevices.orEmpty().map { Paired(it.name ?: "Unnamed device", it.address) }
        .sortedWith(compareByDescending<Paired> { OBD_NAME.containsMatchIn(it.name) }.thenBy { it.name.lowercase() })
} catch (_: SecurityException) {
    emptyList()
}

@Composable
fun ConnectScreen(app: App, go: (String) -> Unit) {
    val context = LocalContext.current
    val c by app.engine.connection.collectAsStateWithLifecycle()
    val device by app.store.device.collectAsStateWithLifecycle()
    val adapter = remember { context.getSystemService(BluetoothManager::class.java).adapter }
    var allowed by remember { mutableStateOf(context.canUseBluetooth()) }
    var on by remember { mutableStateOf(adapter?.isEnabled == true) }
    var devices by remember { mutableStateOf(emptyList<Paired>()) }
    var asked by rememberSaveable { mutableStateOf(false) }
    var scenario by rememberSaveable { mutableStateOf(Scenario.CITY) }
    var showSimulator by rememberSaveable { mutableStateOf(false) }

    fun refresh() {
        allowed = context.canUseBluetooth()
        on = adapter?.isEnabled == true
        devices = if (allowed && on) paired(adapter) else emptyList()
    }
    // Also after coming back from the Bluetooth settings.
    LifecycleResumeEffect(Unit) {
        refresh()
        onPauseOrDispose {}
    }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        asked = true
        refresh()
    }
    val turnOn = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { refresh() }
    fun open(action: String) = try {
        context.startActivity(Intent(action).apply { if (action == Settings.ACTION_APPLICATION_DETAILS_SETTINGS) data = android.net.Uri.fromParts("package", context.packageName, null) })
    } catch (_: ActivityNotFoundException) {
    }

    Page {
        if (c.active) {
            Card(statusText(c)) {
                Muted(
                    c.message?.takeIf { it.isNotEmpty() }
                        ?: if (c.live) "Recording starts by itself when the engine runs, and goes on with the screen off." else "Waiting for the car.",
                )
                if (c.simulated && !allowed) Muted("Without the Bluetooth permission the simulator only records while the app is open.")
                Secondary("Disconnect", Modifier.fillMaxWidth()) { app.engine.disconnect() }
            }
        } else {
            c.message?.takeIf { it.isNotEmpty() }?.let { Notice(Tone.WARN, it) }
        }
        if (c.report != null) MenuRow(Icons.Outlined.Bluetooth, "Compatibility: ${c.report!!.result}", "What this car and adapter support") { go("compatibility") }

        if (!c.active) {
            Card("Your adapter") {
                when {
                    adapter == null -> Muted("This device has no Bluetooth. The simulator below still works.")
                    !allowed -> {
                        Muted("The app needs permission to use Bluetooth, and to show a notification while it records.")
                        Primary("Allow Bluetooth", Modifier.fillMaxWidth()) {
                            permission.launch(
                                buildList {
                                    if (Build.VERSION.SDK_INT >= 31) add(Manifest.permission.BLUETOOTH_CONNECT)
                                    if (Build.VERSION.SDK_INT >= 33) add(Manifest.permission.POST_NOTIFICATIONS)
                                }.toTypedArray(),
                            )
                        }
                        // After two refusals Android no longer shows the question.
                        if (asked) Secondary("Open app settings", Modifier.fillMaxWidth()) { open(Settings.ACTION_APPLICATION_DETAILS_SETTINGS) }
                    }
                    !on -> {
                        Muted("Bluetooth is off.")
                        Primary("Turn on Bluetooth", Modifier.fillMaxWidth()) { turnOn.launch(Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE)) }
                    }
                    else -> {
                        Muted(
                            if (devices.isEmpty()) "Plug the adapter into the car, switch the ignition on, and pair it in the phone's Bluetooth settings. The PIN is usually 1234 or 0000."
                            else "Plug the adapter in, switch the ignition on, and choose it here. The first connection also checks what the car supports.",
                        )
                        for (d in devices) {
                            val label = if (d.address == device.adapterAddress) "${d.name} (last used)" else d.name
                            if (d.address == device.adapterAddress || OBD_NAME.containsMatchIn(d.name)) {
                                Primary(label, Modifier.fillMaxWidth()) { app.engine.connectAdapter(d.address, d.name) }
                            } else {
                                Secondary(label, Modifier.fillMaxWidth()) { app.engine.connectAdapter(d.address, d.name) }
                            }
                        }
                        Secondary("Pair a new adapter", Modifier.fillMaxWidth()) { open(Settings.ACTION_BLUETOOTH_SETTINGS) }
                    }
                }
            }
            Card("Simulator") {
                Muted("Try the app without the car. Simulated drives never count in your totals.")
                if (showSimulator) {
                    Chips(Scenario.entries.map { it to it.label }, scenario) { scenario = it }
                    Primary("Start the simulator", Modifier.fillMaxWidth()) { app.engine.connectSimulator(scenario) }
                } else {
                    Secondary("Choose a drive") { showSimulator = true }
                }
            }
        }
    }
}

@Composable
fun CompatibilityScreen(app: App) {
    val c by app.engine.connection.collectAsStateWithLifecycle()
    val device by app.store.device.collectAsStateWithLifecycle()
    val r = c.report ?: device.report
    Page {
        if (r == null) {
            Card("Not checked yet") { Muted("The check runs at the first connection to an adapter.") }
            return@Page
        }
        Card {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Badge(if (r.result == NOT_COMPATIBLE) Tone.BAD else if (r.result == "Full") Tone.GOOD else Tone.WARN, r.result)
            }
            Muted(r.reason)
            if (r.nextStep.isNotEmpty()) Muted(r.nextStep)
            Line("Checked", dateTime(r.createdAt))
            Line("Adapter", r.adapterVersion ?: "–")
            Line("Protocol", r.protocol.name)
            Line("Battery", "${fmt(r.batteryVoltage, 1)} V")
            Line("Readings per second", fmt(r.readingsPerSecond, 1))
            Line("VIN", maskVin(r.vin))
            Line("Mileage from", r.mileageMethod.label)
        }
        for (n in r.notes) Notice(Tone.WARN, n)
        val address = device.adapterAddress
        if (address != null && !c.simulated) {
            Secondary("Run the check again", Modifier.fillMaxWidth()) { app.engine.connectAdapter(address, device.adapterName ?: "adapter", recheck = true) }
        }
        Card("Readings found") { for (x in r.readings) Line(x.name, "${x.value} ${x.unit}") }
    }
}
