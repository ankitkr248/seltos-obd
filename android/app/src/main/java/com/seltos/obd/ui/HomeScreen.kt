package com.seltos.obd.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.seltos.obd.App
import com.seltos.obd.trip.averageKmpl
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.util.Locale

private const val DAY_MS = 86_400_000L

@Composable
fun HomeScreen(app: App, go: (String) -> Unit) {
    val trips = remember { app.db.dao().trips() }.collectAsStateWithLifecycle(null).value ?: return
    val s by app.store.settings.collectAsStateWithLifecycle()
    val device by app.store.device.collectAsStateWithLifecycle()
    val c by app.engine.connection.collectAsStateWithLifecycle()
    val storageError by app.engine.storageError.collectAsStateWithLifecycle()
    var days by rememberSaveable { mutableStateOf(30) }

    Page {
        storageError?.let { Notice(Tone.BAD, "Saving failed: $it. Free some space on the phone.") }
        if (!c.active) {
            if (device.report == null) {
                Card("Record your drives") {
                    Muted("Connect your Bluetooth OBD adapter once. After that the app connects when you open it and records every drive, also with the screen off.")
                    Primary("Connect", Modifier.fillMaxWidth()) { go("connect") }
                }
            } else {
                Card {
                    Muted(c.message ?: "Not connected.")
                    Primary("Connect", Modifier.fillMaxWidth()) { go("connect") }
                }
            }
        } else if (c.message?.isNotEmpty() == true) {
            Card { Muted(c.message!!) }
        }
        RecordingNow(app)

        val finished = trips.filter { it.end != null && !it.simulated }
        if (finished.isEmpty()) {
            Card("No drives yet") {
                Muted("Your mileage, distance and cost appear here after the first drive. Simulated drives are listed under Trips but do not count here.")
            }
            return@Page
        }
        val backupDue = device.lastBackup?.let { last -> System.currentTimeMillis() - last > 30 * DAY_MS && finished.any { it.start > last } } ?: (finished.size >= 3)
        if (backupDue) {
            Card("Back up your drives") {
                Muted("They are saved on this phone only. Uninstalling the app or losing the phone deletes them.")
                Secondary("Export a backup") { go("settings") }
            }
        }
        Chips(listOf(7 to "7 days", 30 to "30 days", 182 to "6 months", 0 to "All"), days) { days = it }
        val since = if (days == 0) 0 else System.currentTimeMillis() - days * DAY_MS
        val t = remember(trips, days, s.fuelPricePerL) { Totals(trips.filter { it.start >= since }, s.fuelPricePerL) }
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp)) {
            Headline("Average mileage", mileage(t.kmpl, s.mileageUnit), mileageUnit(s.mileageUnit), if (s.calibrated) "Calibrated" else "Estimated", C.headline1, Modifier.weight(1f))
            Headline("Driving time", duration(t.drivingS), "", "${t.real.size} ${if (t.real.size == 1) "trip" else "trips"}", C.headline2, Modifier.weight(1f))
        }
        Card {
            StatGrid(
                "Distance" to "${fmt(t.distanceKm, 1)} km", "Fuel" to "${fmt(t.litres, 1)} L",
                "Fuel cost" to money(t.cost), "Cost per km" to money(if (t.distanceKm >= 0.1) t.cost / t.distanceKm else null, 2),
            )
        }
        finished.first().let { last ->
            Card("Last trip", onClick = { go("trip/${last.id}") }) {
                Muted(dateTime(last.start))
                StatGrid(
                    "Distance" to "${fmt(last.distanceKm, 1)} km", "Time" to duration(last.durationS),
                    "Mileage" to "${mileage(averageKmpl(last.distanceKm, last.fuelL), s.mileageUnit)} ${mileageUnit(s.mileageUnit)}", "Top speed" to "${fmt(last.maxSpeed)} km/h",
                )
            }
        }
        Card("Mileage by month") {
            val bars = remember(trips, s.mileageUnit) {
                val month = DateTimeFormatter.ofPattern("MMM", Locale.ENGLISH)
                val byMonth = finished.groupBy { YearMonth.from(local(it.start)) }
                (5 downTo 0).map { back ->
                    val m = YearMonth.now().minusMonths(back.toLong())
                    val v = byMonth[m]?.let { l -> averageKmpl(l.sumOf { it.distanceKm }, l.sumOf { it.fuelL }) }
                    month.format(m) to if (v == null || s.mileageUnit == "kmpl") v else 100 / v
                }
            }
            BarChart(bars, "Mileage by month", mileageUnit(s.mileageUnit), C.series[0])
        }
    }
}

/** Reads the live state in a part of its own, so the rest of the page is not redrawn with it. */
@Composable
private fun RecordingNow(app: App) {
    val live by app.engine.tracker.state.collectAsStateWithLifecycle()
    val trip = live.trip ?: return
    Card {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Stat("Recording now", "${fmt(trip.distanceKm, 1)} km", Modifier.weight(1f))
            Badge(Tone.GOOD, if (trip.simulated) "Recording (simulated)" else "Recording")
        }
    }
}
