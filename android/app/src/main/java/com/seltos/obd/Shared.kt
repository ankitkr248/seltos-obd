package com.seltos.obd

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

// Typed access to ../shared, the same files the website reads.

@Serializable
enum class Refresh {
    @SerialName("fast") FAST,
    @SerialName("medium") MEDIUM,
    @SerialName("slow") SLOW,
    @SerialName("once") ONCE,
}

@Serializable
data class PidDef(
    val pid: String,
    val key: String,
    val name: String,
    val unit: String,
    val bytes: Int,
    val formula: String,
    val min: Double? = null,
    val max: Double? = null,
    val refresh: Refresh,
    val decimals: Int? = null,
    /** Read only when the car does not support this other PID. */
    val fallbackFor: String? = null,
)

@Serializable data class PidsFile(val service01: List<PidDef>, val supportBlocks: List<String>)

@Serializable data class DtcFile(val codes: Map<String, String>, val groups: Map<String, String>, val subsystems: Map<String, String>)

@Serializable data class FuelProps(val label: String, val afr: Double, val densityGPerL: Double)

@Serializable data class VeConfig(val driving: Double, val idle: Double, val idleMaxRpm: Double, val idleMaxSpeedKmh: Double)

@Serializable data class CoolantConfig(val warnC: Double, val criticalC: Double)

@Serializable
data class VoltageConfig(
    val lowEngineOffV: Double,
    val lowRunningV: Double,
    val lowRunningForS: Double,
    val highV: Double,
    val highForS: Double,
)

@Serializable data class CoastConfig(val minRpm: Double, val minSpeedKmh: Double, val maxMapKpa: Double, val throttleMarginPct: Double)

@Serializable
data class TripConfig(
    val startRpm: Double,
    val startForS: Double,
    val endEngineOffForS: Double,
    val endLostForS: Double,
    val maxGapS: Double,
    val flushEverySamples: Int,
)

@Serializable data class GearConfig(val gears: Int, val initialRpmPerKmh: List<Double>, val matchTolerance: Double, val minSpeedKmh: Double)

@Serializable data class ShiftConfig(val upAboveRpm: Double, val upBelowLoadPct: Double, val downBelowRpm: Double, val downAboveLoadPct: Double)

@Serializable data class CalibrationConfig(val minDistanceKm: Double)

@Serializable
data class VehicleConfig(
    val name: String,
    val displacementL: Double,
    val ve: VeConfig,
    val coolant: CoolantConfig,
    val voltage: VoltageConfig,
    val highRpm: Double,
    val harshBrakeKmhPerS: Double,
    val harshAccelKmhPerS: Double,
    val fuels: Map<String, FuelProps>,
    val defaultFuel: String,
    val coasting: CoastConfig,
    val trip: TripConfig,
    val gearbox: GearConfig,
    val shiftHint: ShiftConfig,
    val calibration: CalibrationConfig,
)

val AppJson = Json {
    ignoreUnknownKeys = true
    encodeDefaults = true
    explicitNulls = true
    coerceInputValues = true
}

object Shared {
    lateinit var pids: List<PidDef>
        private set
    lateinit var supportBlocks: List<String>
        private set
    lateinit var dtc: DtcFile
        private set
    lateinit var vehicle: VehicleConfig
        private set
    lateinit var pidByHex: Map<String, PidDef>
        private set

    /** Fallback PIDs share their key with the main one; the main one is listed here. */
    lateinit var pidByKey: Map<String, PidDef>
        private set

    fun load(read: (String) -> String) {
        val p = AppJson.decodeFromString<PidsFile>(read("pids.json"))
        pids = p.service01
        supportBlocks = p.supportBlocks
        dtc = AppJson.decodeFromString(read("dtc.json"))
        vehicle = AppJson.decodeFromString(read("vehicle.json"))
        pidByHex = pids.associateBy { it.pid }
        pidByKey = pids.filter { it.fallbackFor == null }.associateBy { it.key }
    }
}
