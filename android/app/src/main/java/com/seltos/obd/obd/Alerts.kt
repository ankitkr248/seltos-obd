package com.seltos.obd.obd

import kotlinx.serialization.Serializable

// Alert limits from vehicle.json (PLAN.md section 8). Each alert fires once when its condition becomes true
// (after its hold time) and re-arms when the condition clears.

/** `id` is what the website stores, so backups work both ways. */
enum class AlertType(val id: String, val text: String, val serious: Boolean = false) {
    COOLANT_WARNING("coolant_warning", "Coolant is hot"),
    COOLANT_CRITICAL("coolant_critical", "Coolant critical: stop safely and let the engine cool", true),
    LOW_VOLTAGE_OFF("low_voltage_off", "Battery low with the engine off"),
    LOW_VOLTAGE_RUNNING("low_voltage_running", "Charging voltage low with the engine running"),
    HIGH_VOLTAGE("high_voltage", "Charging voltage too high"),
    HIGH_RPM("high_rpm", "High RPM"),
    HARSH_BRAKE("harsh_brake", "Harsh braking"),
    HARSH_ACCEL("harsh_accel", "Harsh acceleration"),
    ;

    val unit
        get() = when (this) {
            COOLANT_WARNING, COOLANT_CRITICAL -> "°C"
            LOW_VOLTAGE_OFF, LOW_VOLTAGE_RUNNING, HIGH_VOLTAGE -> "V"
            HIGH_RPM -> "rpm"
            HARSH_BRAKE, HARSH_ACCEL -> "km/h per s"
        }

    companion object {
        fun of(id: String) = entries.firstOrNull { it.id == id }
    }
}

data class AlertEvent(val time: Long, val type: AlertType, val value: Double)

@Serializable
data class AlertLimits(
    val coolantWarnC: Double,
    val coolantCriticalC: Double,
    val lowEngineOffV: Double,
    val lowRunningV: Double,
    val lowRunningForS: Double,
    val highV: Double,
    val highForS: Double,
    val highRpm: Double,
)

class AlertMonitor {
    private val since = HashMap<AlertType, Long>()
    private val fired = HashSet<AlertType>()

    fun check(rpm: Double?, coolant: Double?, voltage: Double?, now: Long, l: AlertLimits): List<AlertEvent> {
        val running = rpm != null && rpm > 400
        val out = mutableListOf<AlertEvent>()
        fun rule(type: AlertType, value: Double?, holdS: Double = 0.0, active: (Double) -> Boolean) {
            if (value == null || !active(value)) {
                since.remove(type)
                fired.remove(type)
                return
            }
            val from = since.getOrPut(type) { now }
            if (type !in fired && now - from >= holdS * 1000) {
                fired += type
                out += AlertEvent(now, type, value)
            }
        }
        rule(AlertType.COOLANT_CRITICAL, coolant) { it >= l.coolantCriticalC }
        rule(AlertType.COOLANT_WARNING, coolant) { it >= l.coolantWarnC && it < l.coolantCriticalC }
        rule(AlertType.LOW_VOLTAGE_OFF, voltage) { !running && it < l.lowEngineOffV }
        // The alternator may lower voltage on purpose to save fuel, hence the low limit and the delay.
        rule(AlertType.LOW_VOLTAGE_RUNNING, voltage, l.lowRunningForS) { running && it < l.lowRunningV }
        rule(AlertType.HIGH_VOLTAGE, voltage, l.highForS) { it > l.highV }
        rule(AlertType.HIGH_RPM, rpm) { it > l.highRpm }
        return out
    }
}
