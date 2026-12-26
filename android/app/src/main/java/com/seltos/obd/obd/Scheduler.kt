package com.seltos.obd.obd

import com.seltos.obd.PidDef
import com.seltos.obd.Refresh
import com.seltos.obd.elm.DisconnectedException
import com.seltos.obd.elm.ElmClient
import com.seltos.obd.elm.ElmTimeoutException
import com.seltos.obd.elm.ReplyKind
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

const val BATTERY_KEY = "batteryVoltage"

/** Shorter in tests. */
data class Timing(
    val timeoutMs: Long = 2000,
    val firstQueryMs: Long = 10_000,
    val fallbackMs: Long = 5_000,
    val measureMs: Long = 3000,
    val slowIntervalMs: Long = 10_000,
    /** The car counts as asleep after this long without an answer, and this many unanswered requests in a row. */
    val ignitionOffAfterMs: Long = 5000,
    val ignitionOffAfterRequests: Int = 8,
    val probeEveryMs: Long = 3000,
    /** PLAN section 10: after 2, 5, 10 and 30 s, then every 60 s for 10 minutes. */
    val reconnectDelaysMs: List<Long> = listOf(2000L, 5000L, 10_000L, 30_000L) + List(10) { 60_000L },
)

interface PollEvents {
    fun onReading(r: Reading)
    fun onUnsupported(pid: String)
    fun onWarning(text: String)

    /** false: the car stopped answering (ignition off) and polling paused. true: it answers again. */
    fun onIgnition(on: Boolean)

    /** After repeated timeouts or a lost link. True to keep polling. */
    suspend fun recover(): Boolean
    fun onLost()
}

/**
 * Live polling. Fast: every cycle. Medium: every 5th. Slow: about every 10 s. Once: at start.
 * When the car stops answering, polling pauses and one small probe checks for it to wake up.
 */
class PollScheduler(
    private val client: ElmClient,
    private val pids: List<PidDef>,
    private val timing: Timing,
    private val events: PollEvents,
) {
    private var job: Job? = null
    private val seen = HashSet<String>()
    private val removed = HashSet<String>()
    private val onceDone = HashSet<String>()
    private var delayMs = 0L
    private var lastAnswer = now()
    private var silentInRow = 0

    /** False until the first answer: polling can start with the ignition off, when silence says nothing about a PID. */
    private var answered = false
    var isAsleep = false
        private set

    val isRunning get() = job?.isActive == true

    fun start(scope: CoroutineScope) {
        if (isRunning) return
        lastAnswer = now()
        silentInRow = 0
        job = scope.launch { if (!loop()) events.onLost() }
    }

    suspend fun stop() {
        job?.cancelAndJoin()
        job = null
    }

    private fun now() = System.nanoTime() / 1_000_000

    /** Returns false when the connection is lost for good. */
    private suspend fun loop(): Boolean {
        var cycle = 0
        var lastSlow: Long? = null
        while (true) {
            val active = pids.filter { it.pid !in removed }
            val batch = active.filter { it.refresh == Refresh.FAST }.toMutableList<PidDef?>()
            if (cycle % 5 == 0) batch += active.filter { it.refresh == Refresh.MEDIUM }
            if (lastSlow == null || now() - lastSlow >= timing.slowIntervalMs) {
                lastSlow = now()
                batch += active.filter { it.refresh == Refresh.SLOW }
                batch += null // battery voltage from the adapter
            }
            batch += active.filter { it.refresh == Refresh.ONCE && it.pid !in onceDone }
            if (batch.isEmpty()) delay(500)
            for (item in batch) {
                if (!poll(item)) return false
                if (silentInRow >= timing.ignitionOffAfterRequests && now() - lastAnswer >= timing.ignitionOffAfterMs) {
                    if (!waitForCar()) return false
                    lastSlow = null // slow readings at once, then the normal rhythm
                    break
                }
                if (delayMs > 0) delay(delayMs)
            }
            cycle++
        }
    }

    private fun noteAnswer() {
        lastAnswer = now()
        silentInRow = 0
        answered = true
    }

    /** Ignition off: probe with 0100 until the car answers. False when the connection is lost. */
    private suspend fun waitForCar(): Boolean {
        isAsleep = true
        events.onIgnition(false)
        var probes = 0
        try {
            while (true) {
                delay(timing.probeEveryMs)
                val ok = guarded {
                    // The adapter itself still answers: keep the battery voltage (engine off) up to date.
                    if (probes++ % 10 == 0) readBattery()
                    queryPid(client, "00") is QueryResult.Ok
                } ?: return false
                if (ok) {
                    noteAnswer()
                    events.onIgnition(true)
                    return true
                }
            }
        } finally {
            isAsleep = false
        }
    }

    private suspend fun readBattery() {
        readBatteryVoltage(client)?.let { events.onReading(Reading("ATRV", BATTERY_KEY, it, System.currentTimeMillis())) }
    }

    /** Runs one exchange. Timeouts and a lost link go through recovery. Null: recovery failed. */
    private suspend fun guarded(block: suspend () -> Boolean): Boolean? = try {
        block()
    } catch (_: ElmTimeoutException) {
        if (client.consecutiveTimeouts >= 3 && !events.recover()) null else false
    } catch (_: DisconnectedException) {
        if (events.recover()) false else null
    }

    /** `def` null: battery voltage. Returns false when polling must stop. */
    private suspend fun poll(def: PidDef?): Boolean = guarded {
        if (def == null) {
            readBattery()
            return@guarded true
        }
        when (val r = queryPid(client, def.pid)) {
            is QueryResult.Ok -> {
                if (def.refresh == Refresh.ONCE) onceDone += def.pid
                noteAnswer()
                decodePid(def, r.data)?.let {
                    seen += def.pid
                    events.onReading(it)
                }
            }
            QueryResult.NoData -> {
                silentInRow++
                // Only drop a PID that never answered while others do; one that worked before, or any PID while the
                // whole car is quiet (ignition off), is just missing for now.
                if (answered && def.pid !in seen && now() - lastAnswer < 3000) {
                    removed += def.pid
                    events.onUnsupported(def.pid)
                }
            }
            QueryResult.Mismatch -> {}
            is QueryResult.Error -> when (r.kind) {
                ReplyKind.BUFFER_FULL -> {
                    delayMs = minOf(delayMs + 50, 300)
                    events.onWarning("Adapter buffer full; slowing down to $delayMs ms between requests")
                }
                ReplyKind.UNABLE -> {
                    silentInRow++
                    delay(1000)
                }
                else -> silentInRow++
            }
        }
        true
    } != null
}
