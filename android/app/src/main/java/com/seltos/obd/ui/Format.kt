package com.seltos.obd.ui

import com.seltos.obd.data.Trip
import java.text.NumberFormat
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.roundToLong

private val INDIA: Locale = Locale.forLanguageTag("en-IN")

/** A missing reading is a dash, never 0. */
fun fmt(v: Double?, decimals: Int = 0): String = when {
    v == null || v.isNaN() -> "–"
    v == Double.POSITIVE_INFINITY -> "∞"
    else -> NumberFormat.getNumberInstance(INDIA).apply {
        minimumFractionDigits = decimals
        maximumFractionDigits = decimals
    }.format(v)
}

fun money(v: Double?, decimals: Int = 0) = if (v == null) "–" else "₹${fmt(v, decimals)}"

fun duration(seconds: Double?): String {
    if (seconds == null || !seconds.isFinite()) return "–"
    val s = seconds.roundToLong()
    if (s < 60) return "$s s"
    val m = (s / 60.0).roundToLong()
    return if (m < 60) "$m min" else "${m / 60} h ${m % 60} min"
}

fun mileageUnit(unit: String) = if (unit == "kmpl") "km/l" else "L/100 km"

/** In the chosen unit, without the unit's name. Infinity: coasting with the fuel cut. */
fun mileage(kmpl: Double?, unit: String): String = when {
    kmpl == null || kmpl <= 0 -> "–"
    kmpl == Double.POSITIVE_INFINITY -> if (unit == "kmpl") "∞" else "0.0"
    else -> fmt(if (unit == "kmpl") kmpl else 100 / kmpl, 1)
}

private val DATE_TIME = DateTimeFormatter.ofPattern("d MMM, h:mm a", INDIA)
private val DATE = DateTimeFormatter.ofPattern("d MMM yyyy", INDIA)
private val TIME = DateTimeFormatter.ofPattern("h:mm:ss a", INDIA)

fun local(t: Long) = Instant.ofEpochMilli(t).atZone(ZoneId.systemDefault())!!
fun dateTime(t: Long): String = DATE_TIME.format(local(t))
fun dateTime(iso: String): String = runCatching { dateTime(Instant.parse(iso).toEpochMilli()) }.getOrDefault(iso)
fun dateOnly(t: Long): String = DATE.format(local(t))
fun clock(t: Long): String = TIME.format(local(t))

/** Simulated drives never count in the totals. */
class Totals(trips: List<Trip>, pricePerL: Double) {
    val real = trips.filter { !it.simulated && it.end != null }
    val distanceKm = real.sumOf { it.distanceKm }
    val litres = real.sumOf { it.fuelL }
    val drivingS = real.sumOf { it.durationS }
    val kmpl = com.seltos.obd.trip.averageKmpl(distanceKm, litres)
    val cost = litres * pricePerL
}
