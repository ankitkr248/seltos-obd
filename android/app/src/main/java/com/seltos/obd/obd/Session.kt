package com.seltos.obd.obd

import com.seltos.obd.data.FaultSnapshot
import com.seltos.obd.elm.CommandNotAllowedException
import com.seltos.obd.elm.DisconnectedException
import com.seltos.obd.elm.ElmClient
import com.seltos.obd.elm.LogDir
import com.seltos.obd.elm.ReplyKind
import com.seltos.obd.elm.SetupOptions
import com.seltos.obd.elm.SetupResult
import com.seltos.obd.elm.parseFrames
import com.seltos.obd.elm.runSetup
import com.seltos.obd.elm.selectEngineMessage
import com.seltos.obd.transport.Transport
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.time.Instant

enum class SessionStatus {
    DISCONNECTED,
    CONNECTING,
    READY,
    CHECKING,
    LIVE,

    /** Live, but the car stopped answering: polling paused until it wakes up. */
    IGNITION_OFF,
    RECOVERING,
    LOST,
}

interface SessionEvents {
    fun onStatus(s: SessionStatus)
    fun onReading(r: Reading)
    fun onLog(dir: LogDir, text: String)
}

/**
 * Connection lifecycle: setup, compatibility check, live polling, faults, recovery.
 * `scope` must run on one thread: like the website, nothing here is locked.
 */
class ObdSession(private val scope: CoroutineScope, private val events: SessionEvents, private val timing: Timing = Timing()) {
    var status = SessionStatus.DISCONNECTED
        private set
    var report: CompatibilityReport? = null
        private set
    private var transport: Transport? = null
    private var client: ElmClient? = null
    private var setup: SetupResult? = null
    private var scheduler: PollScheduler? = null
    private var recovering: Deferred<Boolean>? = null
    val supported = HashSet<String>()

    private fun set(s: SessionStatus) {
        status = s
        events.onStatus(s)
    }

    private fun info(text: String) = events.onLog(LogDir.INFO, text)

    /** `preferProtocol`: tried first if the search fails. `fixedProtocol`: no search at all, for a known car. */
    suspend fun connect(t: Transport, preferProtocol: String? = null, fixedProtocol: String? = null): SetupResult {
        disconnect()
        transport = t
        set(SessionStatus.CONNECTING)
        val c = ElmClient(t, timing.timeoutMs, events::onLog)
        client = c
        t.onLost = { reason ->
            c.linkLost(reason)
            // While polling, the scheduler notices by itself.
            if (scheduler?.isRunning != true && setup != null) scope.launch { recover(reason) }
        }
        try {
            t.open()
            return runSetup(c, SetupOptions(timing.firstQueryMs, timing.fallbackMs, preferProtocol = preferProtocol, fixedProtocol = fixedProtocol)).also {
                setup = it
                set(SessionStatus.READY)
            }
        } catch (e: Exception) {
            if (e !is CancellationException) disconnect()
            throw e
        }
    }

    suspend fun check(progress: (String) -> Unit = {}): CompatibilityReport {
        val c = client ?: throw DisconnectedException("Not connected")
        set(SessionStatus.CHECKING)
        val r = runCompatibilityCheck(c, setup!!, timing.measureMs, progress)
        useReport(r)
        set(SessionStatus.READY)
        return r
    }

    /** Uses the report of an earlier check of the same car, so live data can start without checking again. */
    fun useReport(r: CompatibilityReport) {
        report = r
        supported.clear()
        supported += r.supportedPids
    }

    fun startLive() {
        val c = client ?: throw DisconnectedException("Not connected")
        val r = report ?: error("Run the compatibility check first")
        if (scheduler?.isRunning == true) return
        scheduler = PollScheduler(c, planPids(r), timing, object : PollEvents {
            override fun onReading(r: Reading) = events.onReading(r)
            override fun onUnsupported(pid: String) {
                supported -= pid
                info("PID $pid does not answer: not asked again")
            }
            override fun onWarning(text: String) = info(text)
            override fun onIgnition(on: Boolean) {
                info(if (on) "car answers again: polling resumed" else "car not answering: ignition off? polling paused")
                set(if (on) SessionStatus.LIVE else SessionStatus.IGNITION_OFF)
            }
            override suspend fun recover() = recover("no replies")
            override fun onLost() = set(SessionStatus.LOST)
        }).also { it.start(scope) }
        set(SessionStatus.LIVE)
    }

    /** Restarts the setup sequence if the link is open, else reconnects with increasing waits. Single-flight. */
    private suspend fun recover(reason: String): Boolean {
        val run = recovering?.takeIf { it.isActive } ?: scope.async { doRecover(reason) }.also { recovering = it }
        return run.await()
    }

    private suspend fun doRecover(reason: String): Boolean {
        val t = transport ?: return false
        val c = client ?: return false
        info("recovering: $reason")
        set(SessionStatus.RECOVERING)

        /** The adapter answering is enough: with a known protocol, polling itself waits for a sleeping car. */
        suspend fun trySetup(what: String): Boolean = try {
            val s = runSetup(c, SetupOptions(timing.firstQueryMs, timing.fallbackMs, fixedProtocol = setup?.protocolNumber))
            if (s.obdReachable || s.protocolNumber != null) {
                setup = s
                set(if (scheduler?.isRunning != true) SessionStatus.READY else if (scheduler?.isAsleep == true) SessionStatus.IGNITION_OFF else SessionStatus.LIVE)
                true
            } else {
                info("$what: car did not answer")
                false
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            info("$what failed: ${e.message}")
            false
        }

        if (t.isOpen) for (i in 1..3) if (trySetup("restart setup $i")) return true
        for (wait in timing.reconnectDelaysMs) {
            info("reconnect in $wait ms")
            delay(wait)
            t.close()
            try {
                t.open()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                info("reconnect failed: ${e.message}")
                continue
            }
            if (trySetup("setup after reconnect")) return true
        }
        return false
    }

    suspend fun readFaults(): FaultSnapshot {
        val c = client ?: throw DisconnectedException("Not connected")
        val stored = readDtcs(c, "03")
        val pending = readDtcs(c, "07")
        val permanent = readDtcs(c, "0A")
        val monitor = readPid(c, "01")?.monitor
        return FaultSnapshot(
            time = Instant.ofEpochMilli(System.currentTimeMillis()).toString(),
            stored = stored,
            pending = pending,
            permanent = permanent,
            freezeFrame = if (stored.isEmpty()) null else readFreezeFrame(c, supported),
            mil = monitor?.mil,
            monitors = monitor?.monitors.orEmpty(),
            distanceSinceClearKm = if ("31" in supported) readPid(c, "31")?.value else null,
        )
    }

    /** Clears codes only with confirmation and with the engine off (RPM 0 or no RPM reply). */
    suspend fun clearFaults(userConfirmed: Boolean) {
        val c = client ?: throw DisconnectedException("Not connected")
        if (!userConfirmed) throw CommandNotAllowedException("Clearing codes needs confirmation")
        val rpm = (request(c, "010C", 0x41, 0x0c) as? QueryResult.Ok)?.let { (256 * it.data[0] + it.data[1]) / 4.0 }
        val reply = c.clearCodes(userConfirmed, rpm)
        if (reply.kind != ReplyKind.OK) throw Exception("The car refused: ${reply.describe}")
        val msg = selectEngineMessage(parseFrames(reply.lines, c.headers, c.protocol)) {
            it.getOrNull(0) == 0x44 || (it.getOrNull(0) == 0x7f && it.getOrNull(1) == 0x04)
        }
        if (msg?.data?.get(0) != 0x44) {
            throw Exception("The car refused to clear the codes. Switch the engine off, keep the ignition on, and try again.")
        }
    }

    suspend fun disconnect() {
        recovering?.cancelAndJoin()
        recovering = null
        scheduler?.stop()
        scheduler = null
        client?.dispose()
        client = null
        transport?.onLost = null
        transport?.close()
        transport = null
        setup = null
        if (status != SessionStatus.DISCONNECTED) set(SessionStatus.DISCONNECTED)
    }
}
