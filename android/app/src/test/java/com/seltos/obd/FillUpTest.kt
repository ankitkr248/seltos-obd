package com.seltos.obd

import com.seltos.obd.data.AppSettings
import com.seltos.obd.data.FullTankMark
import com.seltos.obd.data.Refuel
import com.seltos.obd.data.Sample
import com.seltos.obd.ui.planFillUp
import com.seltos.obd.ui.speedLine
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.BeforeClass
import org.junit.Test
import java.io.File

class FillUpTest {
    private val mark = FullTankMark("2026-12-01T00:00:00Z", 100.0, 1000.0)
    private val now = "2026-12-20T00:00:00Z"

    @Test
    fun calibratesWithPartialFills() {
        val s = AppSettings(fullTankMark = mark)
        val refuels = listOf(Refuel(date = "2026-12-10T00:00:00Z", litres = 10.0), Refuel(date = "2026-11-10T00:00:00Z", litres = 50.0))
        val f = planFillUp(s, refuels, 23.0, 2300.0, true, rawNow = 130.0, distNow = 1500.0, date = now)
        assertEquals(1.1, f.settings.calibrationFactor, 1e-9) // (23 + 10) / 30
        assertTrue(f.settings.calibrated)
        assertEquals(100.0, f.settings.fuelPricePerL, 1e-9)
        assertEquals(FullTankMark(now, 130.0, 1500.0), f.settings.fullTankMark)
        assertEquals(500.0, f.refuel.distanceKm!!, 1e-9)
        assertFalse(f.shortDistance)
    }

    @Test
    fun asksBelow300Km() = assertTrue(planFillUp(AppSettings(fullTankMark = mark), emptyList(), 5.0, null, true, 105.0, 1100.0, now).shortDistance)

    @Test
    fun partialFillChangesNothing() {
        val s = AppSettings(fullTankMark = mark)
        val f = planFillUp(s, emptyList(), 5.0, null, false, 130.0, 1500.0, now)
        assertEquals(s, f.settings)
        assertNull(f.refuel.distanceKm)
    }

    @Test
    fun firstFullTankOnlySetsTheMark() {
        val f = planFillUp(AppSettings(), emptyList(), 40.0, null, true, 3.0, 40.0, now)
        assertEquals(FullTankMark(now, 3.0, 40.0), f.settings.fullTankMark)
        assertFalse(f.settings.calibrated)
    }

    @Test
    fun speedLineBreaksAtGaps() {
        val at = { s: Int, v: Double? -> Sample(tripId = 1, time = s * 1000L, speed = v) }
        assertEquals(listOf(0L to 15.0, 2000L to null, 4000L to 30.0), speedLine(listOf(at(0, 10.0), at(1, 20.0), at(4, 30.0))))
    }

    companion object {
        @BeforeClass @JvmStatic
        fun load() = Shared.load { File("../../shared/$it").readText() }
    }
}
