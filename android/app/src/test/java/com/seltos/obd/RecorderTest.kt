package com.seltos.obd

import com.seltos.obd.data.Sample
import com.seltos.obd.data.Trip
import com.seltos.obd.trip.Snapshot
import com.seltos.obd.trip.TripEvents
import com.seltos.obd.trip.TripRecorder
import com.seltos.obd.trip.averageKmpl
import com.seltos.obd.trip.finishInterrupted
import com.seltos.obd.trip.newCalibrationFactor
import com.seltos.obd.trip.samplesToCsv
import com.seltos.obd.obd.AlertMonitor
import com.seltos.obd.obd.AlertType
import com.seltos.obd.obd.learnRatios
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import kotlin.math.abs

/** The same cases as web/src/trip/trip.test.ts. */
class RecorderTest {
    private val ended = mutableListOf<Trip>()
    private val samples = mutableListOf<Sample>()
    private var latest: Trip? = null
    private lateinit var rec: TripRecorder
    private var t = 0L

    @Before fun setUp() {
        loadShared()
        val v = Shared.vehicle
        rec = TripRecorder(
            object : TripEvents {
                override fun onStart(trip: Trip) { latest = trip }
                override fun onProgress(trip: Trip, samples: List<Sample>) {
                    latest = trip
                    this@RecorderTest.samples += samples
                }
                override fun onEnd(trip: Trip, samples: List<Sample>, gearObservations: List<Double>) { ended += trip }
            },
            v.trip, v.harshBrakeKmhPerS, v.harshAccelKmhPerS,
        )
    }

    private val drive = Snapshot(speed = 72.0, rpm = 2000.0, lph = 4.0, rawLph = 5.0)

    private fun run(seconds: Int, s: Snapshot? = drive, connected: Boolean = true) = repeat(seconds) {
        rec.tick(s, t, connected)
        t += 1000
    }

    @Test fun startsAfter5SecondsAndAddsUp() {
        run(5)
        assertNull(rec.trip)
        run(3601)
        rec.stop(t)
        assertEquals(72.0, ended[0].distanceKm, 0.05)
        assertEquals(4.0, ended[0].fuelL, 0.005)
        assertEquals(5.0, ended[0].fuelRawL, 0.005)
        assertEquals(18.0, averageKmpl(ended[0].distanceKm, ended[0].fuelL)!!, 0.05)
        assertEquals(false, ended[0].incomplete)
    }

    @Test fun skipsGaps() {
        run(8)
        val before = rec.trip!!.distanceKm
        t += 10_000
        run(1)
        assertEquals(before, rec.trip!!.distanceKm, 0.0)
        assertTrue(rec.trip!!.incomplete)
    }

    @Test fun endsWithEngineOffOrAdapterLost() {
        run(8)
        run(12, Snapshot(speed = 0.0, rpm = 0.0))
        assertEquals(1, ended.size)
        run(7)
        assertNotNull(rec.trip)
        val lostAt = t
        run(180, null, false)
        assertEquals(1, ended.size)
        run(1, null, false)
        assertEquals(2, ended.size)
        assertEquals(lostAt, ended[1].end)
    }

    @Test fun aKilledAppLoses10SecondsAtMost() {
        run(1000)
        val saved = finishInterrupted(latest!!, samples.last().time)!!
        assertTrue(rec.trip!!.distanceKm - saved.distanceKm in 0.0..0.2 + 1e-9)
        assertEquals(samples.last().time, saved.end)
        assertNull(finishInterrupted(latest!!, null))
    }

    @Test fun splitsTimeAndTracksHealth() {
        val s = Snapshot(speed = 30.0, rpm = 2000.0, coolant = 30.0, voltage = 14.1, gear = 3)
        run(1, s.copy(rpm = 0.0, speed = 0.0, voltage = 12.5))
        run(6, s.copy(speed = 0.0, rpm = 900.0, voltage = 11.2))
        repeat(60) { run(1, s.copy(coolant = 30.0 + it)) }
        run(300, s.copy(speed = 90.0, coolant = 90.0))
        run(20, s.copy(speed = 70.0, coolant = 90.0, coasting = true))
        val trip = rec.trip!!
        assertEquals(12.5, trip.restV!!, 0.0)
        assertEquals(11.2, trip.crankV!!, 0.0)
        assertEquals(20.0, trip.coastS, 0.0)
        assertEquals(360.0, trip.cityS + trip.highwayS, 0.0)
        assertTrue(trip.highwayS > 200)
        assertEquals(30.0, trip.coolantStart!!, 0.0)
        assertTrue(trip.warmupS!! > 50)
        assertEquals(14.1, trip.chargeV!!, 0.01)
    }

    @Test fun countsHarshBraking() {
        run(7, drive.copy(speed = 60.0))
        run(1, drive.copy(speed = 45.0))
        assertEquals(1, rec.trip!!.harshBrakes)
    }

    @Test fun lowVoltageNeedsTwoMinutes() {
        val m = AlertMonitor()
        val l = com.seltos.obd.data.AppSettings().limits
        fun at(ms: Long) = m.check(800.0, null, 12.2, ms, l).map { it.type }
        assertEquals(emptyList<AlertType>(), at(0) + at(119_000))
        assertEquals(listOf(AlertType.LOW_VOLTAGE_RUNNING), at(120_000))
        assertEquals(emptyList<AlertType>(), at(121_000))
    }

    @Test fun learnsGears() {
        val truth = listOf(123.3, 66.7, 43.9, 33.1, 27.1, 22.3)
        val obs = truth.flatMap { r -> List(50) { r * (1 + (it % 5 - 2) * 0.005) } }
        learnRatios(obs, Shared.vehicle.gearbox.initialRpmPerKmh).zip(truth).forEach { (a, b) -> assertTrue(abs(a / b - 1) < 0.01) }
    }

    @Test fun calibrationAndCsv() {
        assertEquals(1.1111, newCalibrationFactor(1.0, 40.0, 36.0), 1e-4)
        // 2026-12-26 06:00 UTC, the same row the website's test expects.
        val csv = samplesToCsv(
            listOf(Sample(tripId = 1, time = 1798264800000, speed = 0.0, rpm = 780.0, map = 33.0, voltage = 14.12, throttle = 16.1, fuelLph = 0.72)), true,
        ).trim().lines()
        assertEquals("time_iso,speed_kmh,rpm,coolant_c,voltage_v,throttle_pct,load_pct,fuel_lph,gear,lat,lon", csv[0])
        assertEquals("2026-12-26T06:00:00.000Z,0,780,,14.12,16.1,,0.72,,,", csv[1])
    }
}
