package com.seltos.obd.ui

import android.Manifest
import android.net.Uri
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Bluetooth
import androidx.compose.material.icons.outlined.Build
import androidx.compose.material.icons.automirrored.outlined.FactCheck
import androidx.compose.material.icons.outlined.NotificationsNone
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.seltos.obd.App
import com.seltos.obd.Shared
import com.seltos.obd.data.AppSettings
import com.seltos.obd.data.importBackup
import com.seltos.obd.data.readBackup
import com.seltos.obd.data.writeBackup
import com.seltos.obd.has
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.time.LocalDate

@Composable
fun MoreScreen(go: (String) -> Unit) = Page {
    MenuRow(Icons.Outlined.Bluetooth, "Connect", "Adapter and simulator") { go("connect") }
    MenuRow(Icons.Outlined.Build, "Fault codes", "Read, explain and clear") { go("faults") }
    MenuRow(Icons.Outlined.NotificationsNone, "Alerts", "Temperature, voltage and harsh driving") { go("alerts") }
    MenuRow(Icons.AutoMirrored.Outlined.FactCheck, "Compatibility", "What this car and adapter support") { go("compatibility") }
    MenuRow(Icons.Outlined.Settings, "Settings", "Fuel price, limits, backup") { go("settings") }
}

/** Saved as you type; an invalid value stays red and is not saved. */
@Composable
private fun NumberSetting(label: String, value: Double, range: ClosedFloatingPointRange<Double>, onSave: (Double) -> Unit) {
    fun plain(v: Double) = if (v % 1.0 == 0.0) v.toLong().toString() else v.toString()
    var text by rememberSaveable(label) { mutableStateOf(plain(value)) }
    // Changed elsewhere, e.g. by an import or a fill-up.
    var seen by remember { mutableStateOf(value) }
    if (seen != value) {
        seen = value
        if (number(text) != value) text = plain(value)
    }
    NumberInput(label, text, bad = number(text)?.let { it !in range } ?: true) {
        text = it
        number(it)?.takeIf { v -> v in range }?.let(onSave)
    }
}

@Composable
fun SettingsScreen(app: App) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val s by app.store.settings.collectAsStateWithLifecycle()
    val d by app.store.device.collectAsStateWithLifecycle()
    val c by app.engine.connection.collectAsStateWithLifecycle()
    var message by remember { mutableStateOf<Pair<Tone, String>?>(null) }
    var withRoute by rememberSaveable { mutableStateOf(true) }
    var deleting by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    fun set(change: (AppSettings) -> AppSettings) = app.store.update(change)

    fun work(block: suspend () -> String) {
        busy = true
        message = null
        scope.launch {
            message = try {
                Tone.GOOD to withContext(Dispatchers.IO) { block() }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                app.log.info("settings: $e")
                Tone.BAD to (e.message ?: e.toString())
            } finally {
                busy = false
            }
        }
    }

    val export = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri: Uri? ->
        if (uri != null) {
            work {
                (context.contentResolver.openOutputStream(uri, "wt") ?: error("The file could not be written.")).use { writeBackup(app.db, app.store, withRoute, it) }
                app.store.updateDevice { it.copy(lastBackup = System.currentTimeMillis()) }
                "Backup saved."
            }
        }
    }
    val import = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        if (uri != null) {
            work {
                val b = (context.contentResolver.openInputStream(uri) ?: error("The file could not be read.")).use { readBackup(it.buffered()) }
                val r = importBackup(app.db, app.store, b)
                "Added ${r.trips} trips and ${r.refuels} fill-ups." + (if (r.skipped > 0) " ${r.skipped} trips were already here." else "") + if (r.settingsRestored) " Settings and calibration restored." else ""
            }
        }
    }
    val location = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        val ok = context.has(Manifest.permission.ACCESS_FINE_LOCATION)
        app.store.updateDevice { it.copy(recordLocation = ok) }
        if (!ok) message = Tone.WARN to "The route needs the precise location permission. You can allow it in the phone's settings for this app."
    }
    val notifications = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {}

    Page {
        message?.let { Notice(it.first, it.second) }
        Card("Your data") {
            Muted("Everything is saved on this phone only. Uninstalling the app deletes it, so export a backup now and then. The same file works on the website, both ways.")
            Muted("Last backup: ${d.lastBackup?.let(::dateTime) ?: "never"}")
            CheckRow("Include the routes", withRoute) { withRoute = it }
            Primary(if (busy) "Working…" else "Export backup", Modifier.fillMaxWidth(), enabled = !busy) { export.launch("seltos-obd-backup-${LocalDate.now()}.json") }
            Secondary("Import backup", Modifier.fillMaxWidth(), enabled = !busy) { import.launch(arrayOf("application/json", "text/plain", "application/octet-stream")) }
        }
        Card("Recording") {
            SwitchRow("Connect when the app opens", "To the last adapter", s.autoConnect) { v -> set { it.copy(autoConnect = v) } }
            SwitchRow("Keep the screen on while connected", null, d.keepScreenOn) { v -> app.store.updateDevice { it.copy(keepScreenOn = v) } }
            SwitchRow("Record the route", "GPS, saved on this phone. The map background comes from OpenStreetMap. Starts with the next connection.", d.recordLocation) { v ->
                if (v) location.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
                else app.store.updateDevice { it.copy(recordLocation = false) }
            }
            if (Build.VERSION.SDK_INT >= 33 && !context.has(Manifest.permission.POST_NOTIFICATIONS)) {
                Muted("Notifications are off: you will not see car alerts while the screen shows another app.")
                Secondary("Allow notifications") { notifications.launch(Manifest.permission.POST_NOTIFICATIONS) }
            }
        }
        Card("Fuel and mileage") {
            Chips(Shared.vehicle.fuels.map { it.key to it.value.label }, s.fuel) { v -> set { it.copy(fuel = v) } }
            NumberSetting("Fuel price, ₹ per litre", s.fuelPricePerL, 1.0..1000.0) { v -> set { it.copy(fuelPricePerL = v) } }
            Chips(listOf("kmpl" to "km/l", "l100km" to "L/100 km"), s.mileageUnit) { v -> set { it.copy(mileageUnit = v) } }
            NumberSetting("City below, km/h (average speed)", s.cityHighwayKmh, 20.0..100.0) { v -> set { it.copy(cityHighwayKmh = v) } }
            SwitchRow("Gear shift hints", null, s.shiftHint) { v -> set { it.copy(shiftHint = v) } }
        }
        Card("Alert limits") {
            val l = s.limits
            NumberSetting("Coolant hot, °C", l.coolantWarnC, 80.0..130.0) { v -> set { it.copy(limits = it.limits.copy(coolantWarnC = v)) } }
            NumberSetting("Coolant critical, °C", l.coolantCriticalC, 90.0..140.0) { v -> set { it.copy(limits = it.limits.copy(coolantCriticalC = v)) } }
            NumberSetting("Battery low, engine off, V", l.lowEngineOffV, 10.0..13.0) { v -> set { it.copy(limits = it.limits.copy(lowEngineOffV = v)) } }
            NumberSetting("Charging low, engine running, V", l.lowRunningV, 11.0..14.0) { v -> set { it.copy(limits = it.limits.copy(lowRunningV = v)) } }
            NumberSetting("Charging high, V", l.highV, 14.0..16.0) { v -> set { it.copy(limits = it.limits.copy(highV = v)) } }
            NumberSetting("High RPM", l.highRpm, 2000.0..8000.0) { v -> set { it.copy(limits = it.limits.copy(highRpm = v)) } }
        }
        Card("Problems") {
            Muted("The log has every adapter command and reply, without the VIN. Share it if something does not work.")
            Secondary("Share the log", enabled = !busy) {
                scope.launch {
                    val f = withContext(Dispatchers.IO) { File(context.cacheDir, "share").apply { mkdirs() }.resolve("seltos-obd-log.txt").also(app.log::export) }
                    shareFile(context, f, "text/plain")
                }
            }
            Primary("Delete all data", enabled = !busy && !c.active, danger = true) { deleting = true }
            if (c.active) Muted("Disconnect first to delete the data.")
        }
        Text("Version ${context.packageManager.getPackageInfo(context.packageName, 0).versionName}", color = C.muted)
    }
    if (deleting) {
        Confirm("Delete all data?", "All trips, fill-ups, fault codes, settings and the calibration are removed from this phone. This cannot be undone.", "Delete all", onNo = { deleting = false }) {
            deleting = false
            work {
                app.db.clearAllTables()
                app.store.update { AppSettings() }
                app.store.updateDevice { com.seltos.obd.data.DeviceState() }
                app.log.clear()
                File(context.cacheDir, "share").deleteRecursively()
                File(context.cacheDir, "map").deleteRecursively()
                "All data deleted."
            }
        }
    }
}
