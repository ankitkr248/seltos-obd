package com.seltos.obd.ui

import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.seltos.obd.App
import com.seltos.obd.Shared
import com.seltos.obd.obd.AlertLimits
import com.seltos.obd.obd.SessionStatus
import com.seltos.obd.obd.Shift
import com.seltos.obd.trip.averageKmpl

fun coolantTone(v: Double?, l: AlertLimits): Tone? = when {
    v == null -> null
    v >= l.coolantCriticalC -> Tone.BAD
    v >= l.coolantWarnC -> Tone.WARN
    else -> Tone.GOOD
}

fun toneWord(t: Tone) = when (t) {
    Tone.GOOD -> "Normal"
    Tone.WARN -> "High"
    Tone.BAD -> "Critical"
}

/** Already on the cards above the list, or a code that means nothing to a driver. */
private val SHOWN = setOf("speed", "rpm", "coolant", "monitorStatus", "fuelStatus")

@Composable
fun LiveScreen(app: App, connect: () -> Unit) {
    val c by app.engine.connection.collectAsStateWithLifecycle()
    val live by app.engine.tracker.state.collectAsStateWithLifecycle()
    val s by app.store.settings.collectAsStateWithLifecycle()
    var chart by rememberSaveable { mutableStateOf("speed") }
    val n = live.snapshot
    Page {
        if (!c.active) {
            Card("Not connected") {
                Muted(c.message ?: "Connect the adapter, or try the simulator, to see live readings.")
                Primary("Connect", Modifier.fillMaxWidth(), onClick = connect)
            }
            return@Page
        }
        if (c.status == SessionStatus.IGNITION_OFF) Notice(Tone.WARN, "The ignition is off. Readings continue when the car wakes up.")
        if (c.status == SessionStatus.RECOVERING) Notice(Tone.WARN, "The adapter stopped answering. Reconnecting…")
        if (!c.message.isNullOrEmpty()) Muted(c.message!!)
        for (a in live.alerts.take(3)) Notice(if (a.type.serious) Tone.BAD else Tone.WARN, "${a.type.text} (${fmt(a.value, 1)} ${a.type.unit}, ${clock(a.time)})")
        if (live.alerts.isNotEmpty()) Secondary("Hide alerts") { app.engine.dismissAlerts() }

        Card {
            Row(Modifier.fillMaxWidth()) {
                Stat("Speed, km/h", fmt(n?.speed), Modifier.weight(1f), 44.sp)
                Stat("RPM", fmt(n?.rpm), Modifier.weight(1f), 44.sp)
            }
        }
        Card {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Stat("Coolant", "${fmt(n?.coolant)} °C", Modifier.weight(1f))
                coolantTone(n?.coolant, s.limits)?.let { Badge(it, toneWord(it)) }
            }
            StatGrid(
                "Battery" to "${fmt(n?.voltage, 1)} V",
                "Gear" to (n?.gear?.toString() ?: "–") + when (live.shift) {
                    Shift.UP -> " (shift up)"
                    Shift.DOWN -> " (shift down)"
                    null -> ""
                },
                "Mileage now" to "${mileage(n?.kmpl, s.mileageUnit)} ${mileageUnit(s.mileageUnit)}",
                "Fuel use" to if (n?.coasting == true) "0.0 L/h, coasting" else "${fmt(n?.lph, 1)} L/h",
            )
        }
        val trip = live.trip
        Card(if (trip == null) "No trip yet" else if (trip.simulated) "This trip (simulated)" else "This trip") {
            if (trip == null) {
                Muted("Recording starts by itself when the engine runs.")
            } else {
                StatGrid(
                    "Distance" to "${fmt(trip.distanceKm, 2)} km", "Fuel" to "${fmt(trip.fuelL, 2)} L",
                    "Average mileage" to "${mileage(averageKmpl(trip.distanceKm, trip.fuelL), s.mileageUnit)} ${mileageUnit(s.mileageUnit)}",
                    "Idle" to duration(trip.idleS),
                )
            }
        }
        Card("Last 10 minutes") {
            Chips(listOf("speed" to "Speed", "rpm" to "RPM", "coolant" to "Coolant"), chart) { chart = it }
            when (chart) {
                "rpm" -> LineChart(live.history.map { it.time to it.rpm }, "RPM", "rpm", C.series[1])
                "coolant" -> LineChart(live.history.map { it.time to it.coolant }, "Coolant", "°C", C.series[2])
                else -> LineChart(live.history.map { it.time to it.speed }, "Speed", "km/h", C.series[0])
            }
        }
        val rest = Shared.pids.filter { it.fallbackFor == null && it.key !in SHOWN }.mapNotNull { p -> live.values[p.key]?.let { p to it } }
        if (rest.isNotEmpty()) {
            Card("Engine details") { for ((p, r) in rest) Line(p.name, "${fmt(r.value, p.decimals ?: 0)} ${p.unit}") }
        }
    }
}
