package com.seltos.obd.obd

import com.seltos.obd.PidDef
import com.seltos.obd.Refresh
import com.seltos.obd.Shared
import com.seltos.obd.elm.ElmClient
import com.seltos.obd.elm.ElmTimeoutException
import com.seltos.obd.elm.ReplyKind
import com.seltos.obd.elm.SetupResult
import com.seltos.obd.trip.MileageMethod
import com.seltos.obd.trip.chooseMethod
import kotlinx.serialization.Serializable
import java.time.Instant
import kotlin.math.roundToInt

// Compatibility check (PLAN.md section 5): the first step after connecting to a new car or adapter.

@Serializable data class ReportReading(val pid: String, val name: String, val value: String, val unit: String)

@Serializable data class ReportProtocol(val number: String?, val name: String)

@Serializable
data class CompatibilityReport(
    val id: String,
    val createdAt: String,
    val adapterVersion: String?,
    val batteryVoltage: Double?,
    val protocol: ReportProtocol,
    val service01: Boolean,
    val service22Rpm: Double?,
    val supportedPids: List<String>,
    val readings: List<ReportReading>,
    val vin: String?,
    val readingsPerSecond: Double?,
    val mileageMethod: MileageMethod,
    /** Full, Partial or Not compatible. */
    val result: String,
    val reason: String,
    val nextStep: String,
    val notes: List<String>,
) {
    val usable get() = service01 && result != NOT_COMPATIBLE
}

const val NOT_COMPATIBLE = "Not compatible"

/** A key reading counts as available when the car supports any of its PIDs. */
private val KEY_PIDS = listOf(listOf("0C") to "RPM", listOf("0D") to "speed", listOf("05", "67") to "coolant")

fun maskVin(vin: String?): String = when {
    vin.isNullOrEmpty() -> "–"
    vin.length <= 7 -> "•••"
    else -> vin.take(3) + "•".repeat(vin.length - 7) + vin.takeLast(4)
}

suspend fun runCompatibilityCheck(
    client: ElmClient,
    setup: SetupResult,
    measureMs: Long = 3000,
    progress: (String) -> Unit = {},
): CompatibilityReport {
    val notes = setup.notes.toMutableList()

    // A timeout on one step is noted in the report instead of failing the whole check.
    suspend fun <T> safe(step: String, fallback: T, fn: suspend () -> T): T = try {
        fn()
    } catch (_: ElmTimeoutException) {
        notes += "$step: no reply from the adapter"
        fallback
    }

    progress("Battery voltage")
    val battery = safe("Battery voltage", null) { readBatteryVoltage(client) }

    progress("Supported readings")
    val found = if (setup.obdReachable) safe("Supported readings", null) { readSupportedPids(client) } else null
    val service01 = found != null
    val supported = found.orEmpty()

    progress("Reading each supported value once")
    val readings = Shared.pids.filter { it.pid in supported }.map { def ->
        val r = safe("PID ${def.pid}", null) { readPid(client, def.pid) }
        val value = when {
            r == null -> "no reply"
            r.fuelStatusText != null -> r.fuelStatusText
            r.monitor != null -> "Light ${if (r.monitor.mil) "on" else "off"}, ${r.monitor.dtcCount} codes"
            else -> formatValue(def, r.value)
        }
        ReportReading(def.pid, def.name, value, if (r == null || r.fuelStatusText != null || r.monitor != null) "" else def.unit)
    }

    progress("Vehicle identification number")
    val vin = if (service01) safe("VIN", null) { readVin(client) } else null

    var rpm22: Double? = null
    if (!service01 && setup.first0100.kind != ReplyKind.UNABLE) {
        progress("Trying service 22 (22F40C)")
        rpm22 = safe("Service 22", null) { readRpmService22(client) }
    }

    var rate: Double? = null
    if (service01 && "0C" in supported) {
        progress("Measuring readings per second")
        val start = System.nanoTime()
        fun elapsedMs() = (System.nanoTime() - start) / 1e6
        var count = 0
        var timeouts = 0
        var lastOk = 0.0
        while (elapsedMs() < measureMs && timeouts < 3) {
            try {
                if (queryPid(client, "0C") is QueryResult.Ok) {
                    count++
                    lastOk = elapsedMs()
                }
            } catch (_: ElmTimeoutException) {
                timeouts++
            }
        }
        // Rate over the time of the good replies: a dropped reply's 2 s timeout is not the adapter's speed.
        if (count > 0) rate = (count / maxOf(0.001, lastOk / 1000) * 10).roundToInt() / 10.0
        if (timeouts > 0) notes += "Speed test: $timeouts replies dropped by the adapter"
        if (count == 0) notes += "Speed test: no reply from the adapter"
        else if (rate != null && rate < 5) notes += "Slow adapter: fewer fast readings will be requested."
    }

    val method = if (service01) chooseMethod(supported) else MileageMethod.NONE
    val (result, reason, next) = verdict(setup, service01, supported, rpm22, method)
    val now = System.currentTimeMillis()
    return CompatibilityReport(
        id = "report-$now",
        createdAt = Instant.ofEpochMilli(now).toString(),
        adapterVersion = setup.version,
        batteryVoltage = battery,
        protocol = ReportProtocol(setup.protocolNumber, setup.protocolName),
        service01 = service01,
        service22Rpm = rpm22,
        supportedPids = supported.sorted(),
        readings = readings,
        vin = vin,
        readingsPerSecond = rate,
        mileageMethod = method,
        result = result,
        reason = reason,
        nextStep = next,
        notes = notes,
    )
}

private fun verdict(
    setup: SetupResult,
    service01: Boolean,
    supported: Set<String>,
    rpm22: Double?,
    method: MileageMethod,
): Triple<String, String, String> {
    if (!service01 && rpm22 == null) {
        return if (setup.first0100.kind == ReplyKind.UNABLE) Triple(
            NOT_COMPATIBLE,
            "The adapter works, but the car did not answer on any protocol.",
            "Check the ignition is on and no other app is connected to the adapter, then try again. If another OBD app reads this car with the same adapter, share the log. Otherwise try another ELM327; the car may need a CAN FD adapter.",
        ) else Triple(
            NOT_COMPATIBLE,
            "The car did not return live data (${setup.first0100.describe}).",
            "Turn the ignition on, re-pair the adapter and try again. If it keeps failing, try another adapter.",
        )
    }
    if (!service01) return Triple(
        "Partial",
        "Only service 22 answered (RPM). Standard live data (service 01) is not available.",
        "This version reads service 01 only. A CAN FD adapter may give full access.",
    )
    val missing = KEY_PIDS.filter { k -> k.first.none { it in supported } }.map { it.second }
    if (missing.isEmpty() && method != MileageMethod.NONE) return Triple(
        "Full",
        "All key readings are available. Mileage: ${method.label}.",
        if (method == MileageMethod.SPEED_DENSITY) "Do a tank-fill calibration for accurate mileage." else "Nothing to do.",
    )
    val parts = listOfNotNull(
        missing.takeIf { it.isNotEmpty() }?.let { "missing ${it.joinToString()}" },
        "no reading usable for mileage".takeIf { method == MileageMethod.NONE },
    )
    return Triple("Partial", "Live data works, but ${parts.joinToString(" and ")}.", "The app shows what is available.")
}

private val ESSENTIAL_FAST = setOf("0C", "0D", "0B", "10", "5E")

/** The PIDs to poll. On a slow adapter (under 5 readings/s) only the readings that matter most stay fast. */
fun planPids(report: CompatibilityReport): List<PidDef> {
    val slow = report.readingsPerSecond != null && report.readingsPerSecond < 5
    val has = report.supportedPids.toSet()
    return Shared.pids.filter { it.pid in has && it.fallbackFor !in has }.map {
        if (slow && it.refresh == Refresh.FAST && it.pid !in ESSENTIAL_FAST) it.copy(refresh = Refresh.MEDIUM) else it
    }
}
