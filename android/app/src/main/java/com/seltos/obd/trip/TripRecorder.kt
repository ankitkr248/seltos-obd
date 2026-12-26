package com.seltos.obd.trip

import com.seltos.obd.TripConfig
import com.seltos.obd.data.Sample
import com.seltos.obd.data.Trip
import com.seltos.obd.obd.AlertType
import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

// Trip detection and recording (PLAN.md sections 7 and 10). Pure logic, no storage: callers persist.
// The same rules as web/src/trip/tripRecorder.ts, so both show the same totals.

data class Snapshot(
    val speed: Double? = null,
    val rpm: Double? = null,
    val map: Double? = null,
    val maf: Double? = null,
    val coolant: Double? = null,
    val voltage: Double? = null,
    val throttle: Double? = null,
    val load: Double? = null,
    /** Calibrated and uncalibrated L/h. */
    val lph: Double? = null,
    val rawLph: Double? = null,
    val kmpl: Double? = null,
    val gear: Int? = null,
    val coasting: Boolean = false,
    val iat: Double? = null,
    val fuelLevel: Double? = null,
    val lat: Double? = null,
    val lon: Double? = null,
)

interface TripEvents {
    fun onStart(trip: Trip) {}

    /** Every 10 samples: they and the totals so far, so a crash loses 10 s at most. */
    fun onProgress(trip: Trip, samples: List<Sample>) {}
    fun onEnd(trip: Trip, samples: List<Sample>, gearObservations: List<Double>) {}
    fun onHarsh(type: AlertType, kmhPerS: Double, time: Long, tripId: Long) {}
}

class TripRecorder(
    private val events: TripEvents,
    private val cfg: TripConfig,
    private val harshBrake: Double,
    private val harshAccel: Double,
) {
    var trip: Trip? = null
        private set
    var method = MileageMethod.NONE
    var estimated = true
    var simulated = false
    var cityHighwayKmh = 50.0

    private var aboveSince: Long? = null
    private var offSince: Long? = null
    private var lostSince: Long? = null
    private var lastTick: Long? = null
    private var prevSpeed: Pair<Double, Long>? = null
    private var lastHarsh = Long.MIN_VALUE / 2
    private var buffer = mutableListOf<Sample>()
    private var gearObs = mutableListOf<Double>()
    private val window = ArrayDeque<Pair<Long, Double>>()
    private var restV: Double? = null
    private var startMinV: Double? = null
    private var chargeSum = 0.0
    private var chargeCount = 0
    private var coldStart = false
    private var lastFix: Pair<Double, Double>? = null

    /** Call once a second. `connected` is false while the adapter is lost; `s` may be null then. */
    fun tick(s: Snapshot?, now: Long, connected: Boolean) {
        val current = trip ?: return maybeStart(s, now, connected)

        if (!connected || s == null) {
            val since = lostSince ?: now.also { lostSince = it }
            if (now - since >= cfg.endLostForS * 1000) end(since)
            return
        }
        lostSince = null

        val engineOff = s.rpm == null || s.rpm < cfg.startRpm
        if (engineOff) {
            val since = offSince ?: now.also { offSince = it }
            if (now - since >= cfg.endEngineOffForS * 1000) return end(since)
        } else {
            offSince = null
        }

        var t = current
        val dt = lastTick?.let { (now - it) / 1000.0 } ?: 0.0
        lastTick = now
        if (dt > cfg.maxGapS) {
            t = t.copy(incomplete = true) // skip the gap
        } else if (dt > 0) {
            val speed = s.speed ?: 0.0
            t = t.copy(
                distanceKm = t.distanceKm + speed * dt / 3600,
                fuelL = t.fuelL + (s.lph ?: 0.0) * dt / 3600,
                fuelRawL = t.fuelRawL + (s.rawLph ?: 0.0) * dt / 3600,
            )
            t = when {
                speed < 1 && !engineOff -> t.copy(idleS = t.idleS + dt)
                speed >= 1 && s.coasting -> t.copy(coastS = t.coastS + dt)
                speed >= 1 -> if (windowAverage(now, speed) < cityHighwayKmh) t.copy(cityS = t.cityS + dt) else t.copy(highwayS = t.highwayS + dt)
                else -> t
            }
            if (s.gear != null) t = t.copy(gearS = t.gearS + (s.gear.toString() to (t.gearS[s.gear.toString()] ?: 0.0) + dt))
        }
        if (s.speed != null) t = t.copy(maxSpeed = maxOf(t.maxSpeed, s.speed))
        t = trackHealth(s, now, t)
        t = trackGps(s, t)
        t = checkHarsh(s, now, t)
        if (s.rpm != null && s.speed != null && s.speed > 10 && s.rpm > 1000) gearObs += s.rpm / s.speed
        trip = t

        buffer += Sample(
            tripId = t.id, time = now, speed = s.speed, rpm = s.rpm, map = s.map, maf = s.maf, coolant = s.coolant, voltage = s.voltage,
            throttle = s.throttle, load = s.load, fuelLph = s.lph, gear = s.gear, lat = s.lat, lon = s.lon,
        )
        if (buffer.size >= cfg.flushEverySamples) events.onProgress(t, takeBuffer())
    }

    /** Ends the trip. The end is when the engine stopped or the adapter was lost, if either came first. */
    fun stop(now: Long) {
        if (trip != null) end(lostSince ?: offSince ?: now)
    }

    private fun takeBuffer(): List<Sample> = buffer.also { buffer = mutableListOf() }

    /** 2-minute average speed, including the current reading. */
    private fun windowAverage(now: Long, speed: Double): Double {
        window.addLast(now to speed)
        while (window.isNotEmpty() && now - window.first().first > 120_000) window.removeFirst()
        return window.sumOf { it.second } / window.size
    }

    private fun trackHealth(s: Snapshot, now: Long, trip: Trip): Trip {
        var t = trip
        val elapsed = (now - t.start) / 1000.0
        if (s.coolant != null) {
            if (t.coolantStart == null) {
                t = t.copy(coolantStart = s.coolant)
                coldStart = s.coolant < 70 // only cold starts have a warm-up time
            }
            t = t.copy(coolantMax = maxOf(t.coolantMax ?: s.coolant, s.coolant))
            if (coldStart && t.warmupS == null && s.coolant >= 80) t = t.copy(warmupS = elapsed.roundToInt().toDouble())
        }
        if (s.voltage != null) {
            if (elapsed <= 20) {
                t = t.copy(crankV = minOf(t.crankV ?: s.voltage, s.voltage))
            } else if (elapsed >= 30 && s.rpm != null && s.rpm >= cfg.startRpm) {
                chargeSum += s.voltage
                chargeCount++
                t = t.copy(chargeV = (chargeSum / chargeCount * 100).roundToInt() / 100.0)
            }
        }
        return t
    }

    private fun trackGps(s: Snapshot, t: Trip): Trip {
        if (s.lat == null || s.lon == null) return t
        val fix = s.lat to s.lon
        val prev = lastFix
        // Standing still, GPS wanders: count only moves of 5 m or more.
        val km = prev?.let { distanceKm(it, fix) } ?: 0.0
        if (prev != null && km < 0.005) return t
        lastFix = fix
        return t.copy(gpsDistanceKm = (t.gpsDistanceKm ?: 0.0) + km)
    }

    private fun maybeStart(s: Snapshot?, now: Long, connected: Boolean) {
        // Battery before the start: engine off, and the lowest reading while it starts.
        if (s?.voltage != null) {
            if (s.rpm == null || s.rpm < cfg.startRpm) {
                restV = s.voltage
                startMinV = null
            } else {
                startMinV = minOf(startMinV ?: s.voltage, s.voltage)
            }
        }
        if (!connected || s?.rpm == null || s.rpm <= cfg.startRpm) {
            aboveSince = null
            return
        }
        val since = aboveSince ?: now.also { aboveSince = it }
        if (now - since < cfg.startForS * 1000) return
        val t = Trip(id = now, start = now, method = method, estimated = estimated, simulated = simulated, restV = restV, crankV = startMinV)
        trip = t
        lastTick = null
        offSince = null
        lostSince = null
        prevSpeed = null
        gearObs = mutableListOf()
        window.clear()
        chargeSum = 0.0
        chargeCount = 0
        restV = null
        startMinV = null
        coldStart = false
        lastFix = null
        events.onStart(t)
        tick(s, now, connected)
    }

    private fun checkHarsh(s: Snapshot, now: Long, t: Trip): Trip {
        val speed = s.speed ?: return t
        val prev = prevSpeed
        prevSpeed = speed to now
        if (prev == null) return t
        val dt = (now - prev.second) / 1000.0
        if (dt < 0.5 || dt > 1.5 || now - lastHarsh < 3000) return t
        val rate = (speed - prev.first) / dt
        return when {
            rate <= -harshBrake -> {
                lastHarsh = now
                events.onHarsh(AlertType.HARSH_BRAKE, rate, now, t.id)
                t.copy(harshBrakes = t.harshBrakes + 1)
            }
            rate >= harshAccel -> {
                lastHarsh = now
                events.onHarsh(AlertType.HARSH_ACCEL, rate, now, t.id)
                t.copy(harshAccels = t.harshAccels + 1)
            }
            else -> t
        }
    }

    private fun end(at: Long) {
        val t = trip ?: return
        trip = null
        aboveSince = null
        lastTick = null
        events.onEnd(t.copy(end = at), takeBuffer(), gearObs)
        gearObs = mutableListOf()
    }
}

/** A trip cut off by a crash or an empty phone battery. Totals are saved with each batch of samples, so they match. */
fun finishInterrupted(trip: Trip, lastSampleTime: Long?): Trip? =
    lastSampleTime?.let { trip.copy(end = it, incomplete = true) }

fun distanceKm(a: Pair<Double, Double>, b: Pair<Double, Double>): Double {
    val la = Math.toRadians(a.first)
    val lb = Math.toRadians(b.first)
    val h = sin((lb - la) / 2).pow(2) + cos(la) * cos(lb) * sin(Math.toRadians(b.second - a.second) / 2).pow(2)
    return 2 * 6371.0 * asin(sqrt(h))
}
