package com.seltos.obd

import com.seltos.obd.data.AppSettings
import com.seltos.obd.data.Trip
import com.seltos.obd.obd.AlertEvent
import com.seltos.obd.obd.AlertMonitor
import com.seltos.obd.obd.BATTERY_KEY
import com.seltos.obd.obd.Reading
import com.seltos.obd.obd.Shift
import com.seltos.obd.obd.estimateGear
import com.seltos.obd.obd.shiftHint
import com.seltos.obd.trip.FuelContext
import com.seltos.obd.trip.FuelInputs
import com.seltos.obd.trip.MileageMethod
import com.seltos.obd.trip.Snapshot
import com.seltos.obd.trip.TripRecorder
import com.seltos.obd.trip.instantFuel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

data class HistoryPoint(val time: Long, val speed: Double?, val rpm: Double?, val coolant: Double?)

data class LiveState(
    /** Null while not connected. */
    val snapshot: Snapshot? = null,
    /** The last value of every reading, kept after a disconnect. */
    val values: Map<String, Reading> = emptyMap(),
    val trip: Trip? = null,
    val shift: Shift? = null,
    val alerts: List<AlertEvent> = emptyList(),
    /** One point a second, 10 minutes. */
    val history: List<HistoryPoint> = emptyList(),
)

/** Turns raw readings into the live state: fuel use, gear, coasting, alerts and trip recording. */
class LiveTracker(
    private val settings: () -> AppSettings,
    val recorder: TripRecorder,
    private val onAlert: (AlertEvent, Long?) -> Unit,
) {
    private val _state = MutableStateFlow(LiveState())
    val state: StateFlow<LiveState> = _state

    private val values = HashMap<String, Reading>()
    private val monitor = AlertMonitor()
    private var closedThrottle: Double? = null
    private var alerts = emptyList<AlertEvent>()
    private val history = ArrayDeque<HistoryPoint>()
    private var location: Triple<Double, Double, Long>? = null
    var connected = false
    var method = MileageMethod.NONE

    fun onReading(r: Reading) {
        values[r.key] = r
        if (r.key == "throttle" && (values["rpm"]?.value ?: 0.0) > 400) {
            // The closed-throttle reading is the lowest value seen with the engine running.
            closedThrottle = minOf(closedThrottle ?: r.value, r.value)
        }
    }

    fun onLocation(lat: Double, lon: Double, time: Long) {
        location = Triple(lat, lon, time)
    }

    private fun fresh(key: String, now: Long): Double? {
        val r = values[key] ?: return null
        val maxAge = when (if (key == BATTERY_KEY) Refresh.SLOW else Shared.pidByKey[key]?.refresh ?: Refresh.FAST) {
            Refresh.FAST -> 5000L
            Refresh.MEDIUM -> 8000L
            Refresh.SLOW -> 25_000L
            Refresh.ONCE -> Long.MAX_VALUE
        }
        return r.value.takeIf { now - r.time <= maxAge }
    }

    private fun snapshot(now: Long, s: AppSettings): Snapshot {
        val v = Shared.vehicle
        val i = FuelInputs(
            rpm = fresh("rpm", now), speed = fresh("speed", now), map = fresh("map", now), maf = fresh("maf", now),
            throttle = fresh("throttle", now), fuelRate = fresh("fuelRate", now), lambda = fresh("lambda", now), iat = fresh("iat", now),
            fuelStatus = fresh("fuelStatus", now)?.toInt(),
        )
        val chosen = when (s.mileageMethod) {
            "fuelRate" -> MileageMethod.FUEL_RATE
            "maf" -> MileageMethod.MAF
            "speedDensity" -> MileageMethod.SPEED_DENSITY
            else -> method
        }
        val fuel = instantFuel(
            i,
            FuelContext(
                chosen, v.fuels[s.fuel] ?: v.fuels.getValue(v.defaultFuel), v.displacementL,
                v.ve.copy(driving = s.ve.driving, idle = s.ve.idle), v.coasting, closedThrottle, s.calibrationFactor,
            ),
        )
        val here = location?.takeIf { now - it.third < 5000 }
        return Snapshot(
            speed = i.speed, rpm = i.rpm, map = i.map, maf = i.maf, coolant = fresh("coolant", now),
            voltage = fresh("moduleVoltage", now) ?: fresh(BATTERY_KEY, now), throttle = i.throttle, load = fresh("load", now),
            lph = fuel.lph, rawLph = fuel.rawLph, kmpl = fuel.kmpl, gear = estimateGear(i.rpm, i.speed, s.gearRatios, v.gearbox),
            coasting = fuel.coasting, iat = i.iat, fuelLevel = fresh("fuelLevel", now), lat = here?.first, lon = here?.second,
        )
    }

    /** `record`: once a second. In between, only the screen is refreshed. */
    fun tick(now: Long, record: Boolean) {
        val s = settings()
        val snap = if (connected) snapshot(now, s) else null
        if (record) {
            if (snap != null) for (a in monitor.check(snap.rpm, snap.coolant, snap.voltage, now, s.limits)) raise(a, recorder.trip?.id)
            recorder.cityHighwayKmh = s.cityHighwayKmh
            recorder.tick(snap, now, connected)
            history.addLast(HistoryPoint(now, snap?.speed, snap?.rpm, snap?.coolant))
            while (history.size > 600) history.removeFirst()
        }
        val v = Shared.vehicle
        _state.value = LiveState(
            snapshot = snap,
            values = values.toMap(),
            trip = recorder.trip,
            shift = if (s.shiftHint && snap != null) shiftHint(snap.gear, snap.rpm, snap.load, v.gearbox.gears, v.shiftHint) else null,
            alerts = alerts,
            history = if (record) history.toList() else _state.value.history,
        )
    }

    fun raise(a: AlertEvent, tripId: Long?) {
        alerts = (listOf(a) + alerts).take(5)
        onAlert(a, tripId)
    }

    fun dismissAlerts() {
        alerts = emptyList()
        _state.value = _state.value.copy(alerts = alerts)
    }

    /** Ends the trip and clears the readings, before a new connection or after a disconnect. */
    fun reset(now: Long) {
        recorder.stop(now)
        connected = false
        values.clear()
        closedThrottle = null
        history.clear()
        _state.value = LiveState(alerts = alerts)
    }
}
