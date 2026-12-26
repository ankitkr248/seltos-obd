package com.seltos.obd.data

import android.content.SharedPreferences
import androidx.core.content.edit
import com.seltos.obd.AppJson
import com.seltos.obd.Shared
import com.seltos.obd.obd.AlertLimits
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.Serializable

@Serializable data class VeSetting(val driving: Double, val idle: Double)

@Serializable data class FullTankMark(val date: String, val rawLitresTotal: Double, val distanceTotalKm: Double)

/** Same names as the website's settings, so a backup carries them both ways. */
@Serializable
data class AppSettings(
    val fuel: String = Shared.vehicle.defaultFuel,
    val fuelPricePerL: Double = 105.0,
    val limits: AlertLimits = Shared.vehicle.run {
        AlertLimits(
            coolant.warnC, coolant.criticalC, voltage.lowEngineOffV, voltage.lowRunningV, voltage.lowRunningForS,
            voltage.highV, voltage.highForS, highRpm,
        )
    },
    val ve: VeSetting = Shared.vehicle.ve.run { VeSetting(driving, idle) },
    /** 1 until a tank calibration is done. */
    val calibrationFactor: Double = 1.0,
    val calibrated: Boolean = false,
    /** Totals since the app started recording, uncalibrated litres. */
    val rawLitresTotal: Double = 0.0,
    val distanceTotalKm: Double = 0.0,
    val fullTankMark: FullTankMark? = null,
    val gearRatios: List<Double> = Shared.vehicle.gearbox.initialRpmPerKmh,
    val gearObservations: List<Double> = emptyList(),
    val shiftHint: Boolean = false,
    val mileageMethod: String = "auto",
    val cityHighwayKmh: Double = 50.0,
    val mileageUnit: String = "kmpl",
    val autoConnect: Boolean = true,
)

/** About this phone only: never exported. */
@Serializable
data class DeviceState(
    val adapterAddress: String? = null,
    val adapterName: String? = null,
    val lastProtocol: String? = null,
    /** The last usable report: reconnecting skips the check. */
    val report: com.seltos.obd.obd.CompatibilityReport? = null,
    val recordLocation: Boolean = false,
    val keepScreenOn: Boolean = true,
    val lastBackup: Long? = null,
    /** Service reminders from a website backup: kept and exported again, not shown in this app. */
    val reminders: List<kotlinx.serialization.json.JsonObject> = emptyList(),
)

class SettingsStore(private val prefs: SharedPreferences) {
    private val _settings = MutableStateFlow(load("settings") { AppSettings() })
    private val _device = MutableStateFlow(load("device") { DeviceState() })
    val settings: StateFlow<AppSettings> = _settings
    val device: StateFlow<DeviceState> = _device

    private inline fun <reified T> load(key: String, default: () -> T): T =
        prefs.getString(key, null)?.let { runCatching { AppJson.decodeFromString<T>(it) }.getOrNull() } ?: default()

    @Synchronized
    fun update(change: (AppSettings) -> AppSettings) {
        _settings.value = change(_settings.value)
        prefs.edit { putString("settings", AppJson.encodeToString(AppSettings.serializer(), _settings.value)) }
    }

    @Synchronized
    fun updateDevice(change: (DeviceState) -> DeviceState) {
        _device.value = change(_device.value)
        prefs.edit { putString("device", AppJson.encodeToString(DeviceState.serializer(), _device.value)) }
    }
}
