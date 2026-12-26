package com.seltos.obd

import com.seltos.obd.elm.LogDir
import com.seltos.obd.obd.CompatibilityReport
import com.seltos.obd.obd.ObdSession
import com.seltos.obd.obd.Reading
import com.seltos.obd.obd.SessionEvents
import com.seltos.obd.obd.SessionStatus
import com.seltos.obd.obd.Timing
import com.seltos.obd.transport.Scenario
import com.seltos.obd.transport.Simulator
import com.seltos.obd.trip.MileageMethod
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.util.concurrent.Executors

/** Phase 4 gate: every simulator scenario through the real parser. */
class SessionTest {
    private val fast = Timing(
        timeoutMs = 60, firstQueryMs = 100, fallbackMs = 80, measureMs = 100, slowIntervalMs = 100,
        ignitionOffAfterMs = 200, ignitionOffAfterRequests = 5, probeEveryMs = 100, reconnectDelaysMs = listOf(100, 300, 600, 1200),
    )

    private class Rig(scenario: Scenario, timing: Timing, timeScale: Double, val scope: CoroutineScope) : SessionEvents {
        val sim = Simulator(scenario, scope, latencyMs = 1, timeScale = timeScale, seed = 7)
        val session = ObdSession(scope, this, timing)
        val statuses = mutableListOf<SessionStatus>()
        val readings = mutableListOf<Reading>()
        val sent = mutableListOf<String>()
        override fun onStatus(s: SessionStatus) { statuses += s }
        override fun onReading(r: Reading) { readings += r }
        override fun onLog(dir: LogDir, text: String) { if (dir == LogDir.TX) sent += text }
    }

    @Before fun load() = loadShared()

    private fun rig(scenario: Scenario, timeScale: Double = 20.0, block: suspend Rig.() -> Unit) {
        val d = Executors.newSingleThreadExecutor().asCoroutineDispatcher()
        d.use { runBlocking { withContext(d) { Rig(scenario, fast, timeScale, CoroutineScope(d)).run { block(); session.disconnect() } } } }
    }

    @Test fun everyScenarioRuns() = Scenario.entries.forEach { s ->
        rig(s) {
            session.connect(sim)
            val r = session.check()
            assertEquals(s.label, s != Scenario.UNSUPPORTED, r.usable)
            if (r.usable) {
                session.startLive()
                delay(300)
                assertTrue(s.label, readings.any { it.key == "rpm" })
            }
        }
    }

    @Test fun fullReport() = rig(Scenario.SELTOS_2026) {
        val setup = session.connect(sim)
        val r: CompatibilityReport = session.check()
        assertEquals("6", setup.protocolNumber)
        assertEquals("Full", r.result)
        assertEquals(MileageMethod.SPEED_DENSITY, r.mileageMethod)
        assertEquals("SIMSELTOS26000001", r.vin)
        assertTrue("67" in r.supportedPids && "05" !in r.supportedPids)
        session.startLive()
        delay(400)
        assertTrue(readings.map { it.key }.containsAll(listOf("rpm", "speed", "map", "throttle", "coolant", "batteryVoltage")))
    }

    @Test fun brokenSearchFindsTheProtocolByHand() = rig(Scenario.BROKEN_SEARCH) {
        assertEquals("6", session.connect(sim).protocolSetByHand)
        assertEquals("Full", session.check().result)
    }

    @Test fun knownCarWithIgnitionOffStartsWhenItWakes() {
        lateinit var report: CompatibilityReport
        rig(Scenario.IGNITION_OFF) {
            session.connect(sim)
            report = session.check()
        }
        rig(Scenario.IGNITION_OFF) {
            sim.open()
            delay(1200) // virtual 24 s: off until 50 s
            val setup = session.connect(sim, fixedProtocol = "6")
            assertFalse(setup.obdReachable)
            assertEquals(listOf("ATSP6"), sent.filter { it.startsWith("ATSP") })
            session.useReport(report)
            session.startLive()
            delay(600)
            assertEquals(SessionStatus.IGNITION_OFF, session.status)
            delay(1500)
            assertEquals(SessionStatus.LIVE, session.status)
            assertTrue("0C" in session.supported)
            assertTrue(readings.any { it.key == "rpm" && it.value > 400 })
        }
    }

    @Test fun survivesALostConnection() = rig(Scenario.LOST_CONNECTION, timeScale = 10.0) {
        session.connect(sim)
        session.check()
        session.startLive()
        delay(4500) // silent from 2 s to 3.5 s
        assertTrue(SessionStatus.RECOVERING in statuses)
        assertEquals(SessionStatus.LIVE, session.status)
        assertTrue(System.currentTimeMillis() - readings.last().time < 500)
    }

    @Test fun faultsAreReadAndClearedOnlyWithTheEngineOff() = rig(Scenario.FAULT) {
        session.connect(sim)
        session.check()
        val f = session.readFaults()
        assertEquals(listOf("P0301"), f.stored)
        assertEquals("P0301", f.freezeFrame?.code)
        assertEquals(true, f.mil)
        assertTrue(runCatching { session.clearFaults(true) }.isFailure)
        sim.manualEngine = false
        delay(50)
        assertTrue(runCatching { session.clearFaults(false) }.isFailure)
        session.clearFaults(true)
        val after = session.readFaults()
        assertEquals(emptyList<String>(), after.stored)
        assertEquals(listOf("P0301"), after.permanent)
        assertNull(after.freezeFrame)
    }
}
