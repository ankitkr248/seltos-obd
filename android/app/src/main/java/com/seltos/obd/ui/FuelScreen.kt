package com.seltos.obd.ui

import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.seltos.obd.App
import com.seltos.obd.Shared
import com.seltos.obd.data.AppSettings
import com.seltos.obd.data.FullTankMark
import com.seltos.obd.data.Refuel
import com.seltos.obd.trip.newCalibrationFactor
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import java.time.Instant
import java.util.Locale
import kotlin.math.roundToLong

/** A fill-up and what it does to the calibration (PLAN.md section 7), as on the website. */
data class FillUp(val refuel: Refuel, val settings: AppSettings, val text: String, val shortDistance: Boolean)

fun planFillUp(s: AppSettings, refuels: List<Refuel>, litres: Double, paid: Double?, full: Boolean, rawNow: Double, distNow: Double, date: String): FillUp {
    val mark = s.fullTankMark
    val before = s.calibrationFactor
    var after = before
    var text = "Saved ${fmt(litres, 2)} L."
    var short = false
    val km = if (mark != null) distNow - mark.distanceTotalKm else 0.0
    val appLitres = if (mark != null) (rawNow - mark.rawLitresTotal) * before else 0.0
    if (full && mark != null) {
        // Partial fills since the last full tank count too.
        val filled = litres + refuels.filter { !it.fullTank && it.date > mark.date }.sumOf { it.litres }
        if (appLitres <= 0) {
            text = "Saved. The app recorded no fuel since the last full tank, so it could not calibrate; this fill is the new starting point."
        } else {
            short = km < Shared.vehicle.calibration.minDistanceKm
            after = newCalibrationFactor(before, filled, appLitres)
            text = "Calibrated: factor ${fmt(before, 3)} → ${fmt(after, 3)}. Tank mileage ${fmt(km / filled, 1)} km/l."
        }
    } else if (full) {
        text = "Full tank saved. Drive at least 300 km with the app recording, then add the next full fill-up to calibrate."
    }
    val calibratedNow = full && mark != null
    return FillUp(
        Refuel(
            date = date, litres = litres, price = paid, fullTank = full,
            appLitres = appLitres.takeIf { calibratedNow }, distanceKm = km.takeIf { calibratedNow }, factorBefore = before, factorAfter = after,
        ),
        s.copy(
            fullTankMark = if (full) FullTankMark(date, rawNow, distNow) else mark,
            calibrationFactor = after,
            calibrated = s.calibrated || after != before,
            fuelPricePerL = if (paid != null) (paid / litres * 100).roundToLong() / 100.0 else s.fuelPricePerL,
        ),
        text, short,
    )
}

fun number(text: String) = text.trim().replace(',', '.').toDoubleOrNull()?.takeIf { it.isFinite() }

@Composable
fun FuelScreen(app: App) {
    val dao = app.db.dao()
    val refuels by remember { dao.refuels() }.collectAsStateWithLifecycle(emptyList())
    val s by app.store.settings.collectAsStateWithLifecycle()
    // Litres and km of the trip being recorded are not in the totals yet.
    val running by remember {
        app.engine.tracker.state.map { l -> l.trip?.takeIf { !it.simulated }?.let { it.fuelRawL to it.distanceKm } ?: (0.0 to 0.0) }.distinctUntilChanged()
    }.collectAsStateWithLifecycle(0.0 to 0.0)
    var litres by rememberSaveable { mutableStateOf("") }
    var paid by rememberSaveable { mutableStateOf("") }
    var full by rememberSaveable { mutableStateOf(true) }
    var message by remember { mutableStateOf<Pair<Tone, String>?>(null) }
    var ask by remember { mutableStateOf<FillUp?>(null) }
    var deleting by remember { mutableStateOf<Refuel?>(null) }
    var resetting by remember { mutableStateOf(false) }
    val rawNow = s.rawLitresTotal + running.first
    val distNow = s.distanceTotalKm + running.second

    fun save(f: FillUp) {
        app.scope.launch { dao.addRefuel(f.refuel) }
        // Only what the fill-up changes: a trip may end at the same moment and add to the totals.
        app.store.update {
            it.copy(
                fullTankMark = f.settings.fullTankMark, calibrationFactor = f.settings.calibrationFactor,
                calibrated = f.settings.calibrated, fuelPricePerL = f.settings.fuelPricePerL,
            )
        }
        litres = ""
        paid = ""
        full = true
        ask = null
        message = Tone.GOOD to f.text
    }

    Page {
        Card("Add a fill-up") {
            NumberInput("Litres", litres) { litres = it }
            NumberInput("Amount paid (₹), optional", paid) { paid = it }
            CheckRow("Full tank (filled to the first click)", full) { full = it }
            Primary("Save fill-up", Modifier.fillMaxWidth()) {
                val l = number(litres)
                if (l == null || l <= 0) {
                    message = Tone.BAD to "Enter the litres filled."
                } else {
                    val f = planFillUp(s, refuels, l, number(paid)?.takeIf { it > 0 }, full, rawNow, distNow, Instant.now().toString())
                    if (f.shortDistance) ask = f else save(f)
                }
            }
            message?.let { Notice(it.first, it.second) }
        }
        Card("Calibration") {
            Badge(if (s.calibrated) Tone.GOOD else Tone.WARN, if (s.calibrated) "Calibrated" else "Estimated")
            Text("Factor ${String.format(Locale.US, "%.3f", s.calibrationFactor)}")
            val mark = s.fullTankMark
            if (mark == null) {
                Muted("1. Fill to the first click and save it here as a full tank.\n2. Drive at least 300 km with the app recording.\n3. Fill again at the same pump and save it as a full tank.")
            } else {
                val km = distNow - mark.distanceTotalKm
                val left = Shared.vehicle.calibration.minDistanceKm - km
                Muted(
                    "Since the full tank on ${dateTime(mark.date)}: ${fmt(km)} km recorded, the app calculated ${fmt((rawNow - mark.rawLitresTotal) * s.calibrationFactor, 2)} L. " +
                        if (left > 0) "Drive ${fmt(left)} km more before the next full fill-up." else "Ready to calibrate at the next full fill-up.",
                )
            }
            if (s.calibrated) Secondary("Reset calibration") { resetting = true }
        }
        Card("Fill-ups") {
            if (refuels.isEmpty()) Muted("None yet. A full tank starts the calibration.")
            for (r in refuels) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    androidx.compose.foundation.layout.Column(Modifier.weight(1f)) {
                        Text("${fmt(r.litres, 2)} L" + if (r.price != null) ", ${money(r.price)}" else "")
                        Muted(dateTime(r.date) + (if (r.fullTank) ", full tank" else ", partial") + if (r.fullTank && r.distanceKm != null) ", ${fmt(r.distanceKm / r.litres, 1)} km/l" else "")
                    }
                    IconButton({ deleting = r }) { Icon(Icons.Outlined.Delete, "Delete fill-up", tint = C.muted) }
                }
            }
        }
    }
    ask?.let { f ->
        Confirm("Calibrate already?", "Only ${fmt(f.refuel.distanceKm)} km recorded since the last full tank; 300 km or more gives a reliable factor.", "Calibrate", danger = false, onNo = { ask = null }) { save(f) }
    }
    deleting?.let { r ->
        Confirm("Delete this fill-up?", "The calibration factor stays as it is.", "Delete", onNo = { deleting = null }) {
            app.scope.launch { dao.deleteRefuel(r.id) }
            deleting = null
        }
    }
    if (resetting) {
        Confirm("Reset the calibration?", "The factor goes back to 1 and mileage is estimated again.", "Reset", onNo = { resetting = false }) {
            app.store.update { it.copy(calibrationFactor = 1.0, calibrated = false) }
            resetting = false
        }
    }
}
