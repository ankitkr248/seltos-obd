package com.seltos.obd.trip

import com.seltos.obd.data.Sample
import java.math.BigDecimal
import java.math.RoundingMode
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

// CSV export (PLAN.md section 10). Empty cell when there is no reading; never 0. No VIN.

private val ISO = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'").withZone(ZoneOffset.UTC)

private fun cell(v: Double?, decimals: Int): String =
    if (v == null || !v.isFinite()) "" else BigDecimal(v).setScale(decimals, RoundingMode.HALF_UP).stripTrailingZeros().toPlainString()

fun samplesToCsv(rows: List<Sample>, location: Boolean): String = buildString {
    append("time_iso,speed_kmh,rpm,coolant_c,voltage_v,throttle_pct,load_pct,fuel_lph,gear")
    append(if (location) ",lat,lon\n" else "\n")
    for (r in rows) {
        val v = mutableListOf(
            ISO.format(Instant.ofEpochMilli(r.time)), cell(r.speed, 0), cell(r.rpm, 0), cell(r.coolant, 0), cell(r.voltage, 2),
            cell(r.throttle, 1), cell(r.load, 1), cell(r.fuelLph, 3), r.gear?.toString().orEmpty(),
        )
        if (location) v += listOf(cell(r.lat, 6), cell(r.lon, 6))
        append(v.joinToString(",")).append('\n')
    }
}
