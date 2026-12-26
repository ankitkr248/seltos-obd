package com.seltos.obd.obd

import com.seltos.obd.PidDef
import com.seltos.obd.Shared
import com.seltos.obd.elm.hex2
import com.seltos.obd.elm.hexToBytes
import kotlinx.serialization.Serializable
import java.util.Locale

// PID decoders (PLAN.md section 6). A and B are the first and second data bytes.

@Serializable data class MonitorInfo(val name: String, val available: Boolean, val complete: Boolean)

data class MonitorStatus(val mil: Boolean, val dtcCount: Int, val monitors: List<MonitorInfo>)

data class Reading(
    val pid: String,
    val key: String,
    val value: Double,
    val time: Long,
    /** PID 03 as text, e.g. "Closed loop". */
    val fuelStatusText: String? = null,
    val monitor: MonitorStatus? = null,
)

private val FUEL_STATUS = mapOf(
    0 to "Engine off",
    1 to "Open loop, warming up",
    2 to "Closed loop",
    4 to "Open loop, load or fuel cut",
    8 to "Open loop, system fault",
    16 to "Closed loop, sensor fault",
)

private val SPARK_MONITORS = listOf(
    "Catalyst", "Heated catalyst", "Fuel vapour (EVAP)", "Secondary air",
    "A/C refrigerant", "Oxygen sensor", "Oxygen sensor heater", "EGR / VVT",
)

fun decodeMonitorStatus(d: List<Int>): MonitorStatus {
    val a = d.getOrElse(0) { 0 }
    val b = d.getOrElse(1) { 0 }
    val c = d.getOrElse(2) { 0 }
    val e = d.getOrElse(3) { 0 }
    val m = mutableListOf(
        MonitorInfo("Misfire", b and 0x01 != 0, b and 0x10 == 0),
        MonitorInfo("Fuel system", b and 0x02 != 0, b and 0x20 == 0),
        MonitorInfo("Components", b and 0x04 != 0, b and 0x40 == 0),
    )
    // Bit 3 of B set means a diesel engine; the Seltos 1.5 is petrol (spark ignition).
    if (b and 0x08 == 0) SPARK_MONITORS.forEachIndexed { i, name -> m += MonitorInfo(name, c and (1 shl i) != 0, e and (1 shl i) == 0) }
    return MonitorStatus(a and 0x80 != 0, a and 0x7f, m.filter { it.available })
}

/** Numeric formulas. Returns null when the reply carries no value. */
fun applyFormula(formula: String, data: List<Int>): Double? {
    val a = data.getOrElse(0) { 0 }
    val b = data.getOrElse(1) { 0 }
    val ab = (256 * a + b).toDouble()
    return when (formula) {
        "uint8" -> a.toDouble()
        "uint8_minus40" -> a - 40.0
        "pct255" -> 100.0 * a / 255
        "uint16" -> ab
        "uint16_div4" -> ab / 4
        "uint16_div20" -> ab / 20
        "uint16_div100" -> ab / 100
        "uint16_div1000" -> ab / 1000
        "lambda" -> 2 * ab / 65536
        "fuel_trim" -> 100.0 * a / 128 - 100
        // PID 67: A says which sensors are fitted (bit 0 = sensor A in B, bit 1 = sensor B in C).
        "coolant_ab" -> when {
            a and 0x01 != 0 -> b - 40.0
            a and 0x02 != 0 -> data.getOrElse(2) { 0 } - 40.0
            else -> null
        }
        "fuel_system_status" -> a.toDouble()
        "monitor_status" -> (a and 0x7f).toDouble()
        else -> null
    }
}

/** Decodes the data bytes that follow "41 PID". Null when the value is missing or out of range. */
fun decodePid(def: PidDef, data: List<Int>, time: Long = System.currentTimeMillis()): Reading? {
    if (data.size < def.bytes) return null
    val v = applyFormula(def.formula, data) ?: return null
    if (def.min != null && v < def.min - 1e-9) return null
    if (def.max != null && v > def.max + 1e-9) return null
    return Reading(
        def.pid, def.key, v, time,
        fuelStatusText = if (def.formula == "fuel_system_status") FUEL_STATUS[data[0]] ?: "Status ${data[0]}" else null,
        monitor = if (def.formula == "monitor_status") decodeMonitorStatus(data) else null,
    )
}

/** Decodes a full service 01 reply without header, e.g. "410C1AF8". */
fun decodeReplyHex(hex: String): Reading? {
    val b = hexToBytes(hex)
    if (b.size < 3 || b[0] != 0x41) return null
    return Shared.pidByHex[hex2(b[1])]?.let { decodePid(it, b.drop(2)) }
}

/** Decodes a supported-PIDs bitmask reply (0100, 0120, ...): the PIDs, and whether the next block exists. */
fun parseSupportedPids(base: Int, data: List<Int>): Pair<List<String>, Boolean> {
    val pids = (0 until 32).filter { data.getOrElse(it / 8) { 0 } and (0x80 shr (it % 8)) != 0 }.map { hex2(base + it + 1) }
    val next = hex2(base + 0x20)
    return pids.filter { it != next } to (next in pids)
}

fun formatValue(def: PidDef?, value: Double): String = String.format(Locale.US, "%.${def?.decimals ?: 1}f", value)
