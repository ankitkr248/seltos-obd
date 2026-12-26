package com.seltos.obd

import com.seltos.obd.data.AlertRecord
import com.seltos.obd.data.FaultSnapshot
import com.seltos.obd.data.ObdDao
import com.seltos.obd.data.Sample
import com.seltos.obd.data.SettingsStore
import com.seltos.obd.data.Trip
import com.seltos.obd.elm.LogDir
import com.seltos.obd.obd.AlertEvent
import com.seltos.obd.obd.AlertType
import com.seltos.obd.obd.CompatibilityReport
import com.seltos.obd.obd.ObdSession
import com.seltos.obd.obd.Reading
import com.seltos.obd.obd.SessionEvents
import com.seltos.obd.obd.SessionStatus
import com.seltos.obd.obd.Timing
import com.seltos.obd.obd.learnRatios
import com.seltos.obd.transport.Scenario
import com.seltos.obd.transport.Simulator
import com.seltos.obd.transport.Transport
import com.seltos.obd.trip.TripEvents
import com.seltos.obd.trip.TripRecorder
import com.seltos.obd.trip.finishInterrupted
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.concurrent.Executors

data class Connection(
    val status: SessionStatus = SessionStatus.DISCONNECTED,
    /** Connected or trying to be: the foreground service runs. */
    val active: Boolean = false,
    val simulated: Boolean = false,
    /** What happens now, or why it stopped. */
    val message: String? = null,
    /** From the last check, also one that failed. */
    val report: CompatibilityReport? = null,
) {
    val live get() = status == SessionStatus.LIVE
}

/**
 * Connects, records and saves. Lives as long as the process; the foreground service keeps the process alive.
 * All state is touched on one thread only.
 */
class Engine(
    private val dao: ObdDao,
    private val store: SettingsStore,
    private val log: LogBook,
    private val openAdapter: (address: String, name: String, scope: CoroutineScope) -> Transport,
    private val startService: () -> Unit,
    private val notifyAlert: (AlertEvent) -> Unit,
    private val timing: Timing = Timing(),
) : SessionEvents, TripEvents {
    private val dispatcher = Executors.newSingleThreadExecutor { Thread(it, "obd-engine") }.asCoroutineDispatcher()
    private val scope = CoroutineScope(SupervisorJob() + dispatcher + CoroutineExceptionHandler { _, e -> log.info("error: ${e.stackTraceToString()}") })

    private val _connection = MutableStateFlow(Connection())
    val connection: StateFlow<Connection> = _connection

    /** Saving failed, e.g. the phone is full. */
    val storageError = MutableStateFlow<String?>(null)

    private val vehicle = Shared.vehicle
    private val recorder = TripRecorder(this, vehicle.trip, vehicle.harshBrakeKmhPerS, vehicle.harshAccelKmhPerS)
    val tracker = LiveTracker({ store.settings.value }, recorder, ::onAlert)
    private val session = ObdSession(scope, this, timing)
    private val writes = Channel<suspend () -> Unit>(Channel.UNLIMITED)
    private var job: Job? = null
    private var ticker: Job? = null
    private var ignitionOffSince: Long? = null

    /** Set by Disconnect: no automatic connection until the user connects again or restarts the app. */
    private var userStopped = false
    var simulator: Simulator? = null
        private set

    init {
        // One writer, so writes land in the order they happened.
        scope.launch {
            for (w in writes) {
                try {
                    w()
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    log.info("storage failed: $e")
                    storageError.value = e.message ?: e.toString()
                }
            }
        }
        write { finishOpenTrips() }
    }

    private fun write(w: suspend () -> Unit) {
        writes.trySend(w)
    }

    /** Trips still open when the app was killed. */
    private suspend fun finishOpenTrips() {
        for (t in dao.openTrips()) {
            if (t.id == recorder.trip?.id) continue
            val done = finishInterrupted(t, dao.lastSampleTime(t.id))
            if (done == null) {
                dao.deleteTrip(t.id) // killed within seconds of starting: nothing recorded
            } else {
                dao.saveTrip(done)
                addTotals(done, emptyList())
                log.info("finished interrupted trip ${t.id}")
            }
        }
    }

    // ---- Connecting ----

    fun connectAdapter(address: String, name: String, recheck: Boolean = false) = begin {
        userStopped = false
        store.updateDevice {
            if (it.adapterAddress == address) it.copy(adapterName = name) else it.copy(adapterAddress = address, adapterName = name, report = null)
        }
        val known = store.device.value.report?.takeIf { !recheck }
        val protocol = store.device.value.lastProtocol
        // A known car: keep trying (PLAN section 10). A first connection: say what is wrong at once.
        val waits = if (known != null) listOf(0L) + timing.reconnectDelaysMs else listOf(0L)
        for ((i, wait) in waits.withIndex()) {
            if (i > 0) say("Adapter not in reach. Trying again…")
            delay(wait)
            try {
                say("Connecting to $name…")
                val setup = session.connect(openAdapter(address, name, scope), preferProtocol = protocol, fixedProtocol = protocol.takeIf { known != null })
                if (known != null) {
                    session.useReport(known)
                    _connection.value = _connection.value.copy(report = known)
                } else {
                    val report = session.check { say("Checking: $it") }
                    _connection.value = _connection.value.copy(report = report)
                    if (!report.usable) return@begin finish("${report.reason} ${report.nextStep}")
                    store.updateDevice { it.copy(report = report, lastProtocol = setup.protocolNumber) }
                }
                return@begin goLive()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                log.info("connect failed: $e")
                if (i == waits.lastIndex) {
                    return@begin finish("Could not reach $name. Check that it is plugged in, the ignition is on, and no other app is connected to it.")
                }
            }
        }
    }

    fun connectSimulator(scenario: Scenario) = begin {
        val sim = Simulator(scenario, scope)
        simulator = sim
        _connection.value = _connection.value.copy(simulated = true)
        try {
            session.connect(sim)
            val report = session.check { say("Checking: $it") }
            _connection.value = _connection.value.copy(report = report)
            if (report.usable) goLive() else finish("${report.reason} ${report.nextStep}")
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            finish("The simulator stopped: ${e.message}")
        }
    }

    /** When the app opens. Does nothing without a known adapter, or after the user pressed Disconnect. */
    fun autoConnect() {
        scope.launch {
            val d = store.device.value
            if (_connection.value.active || userStopped || !store.settings.value.autoConnect || d.adapterAddress == null || d.report == null) return@launch
            connectAdapter(d.adapterAddress, d.adapterName ?: "adapter")
        }
    }

    fun disconnect() {
        scope.launch {
            userStopped = true
            job?.cancelAndJoin()
            finish(null)
        }
    }

    fun dismissAlerts() {
        scope.launch { tracker.dismissAlerts() }
    }

    private fun begin(block: suspend () -> Unit) {
        // Before leaving the caller: Android only allows starting the service while the app is on screen.
        startService()
        scope.launch {
            job?.cancelAndJoin()
            tracker.reset(System.currentTimeMillis())
            simulator = null
            _connection.value = Connection(SessionStatus.CONNECTING, active = true)
            job = launch { block() }
        }
    }

    private fun say(text: String) {
        _connection.value = _connection.value.copy(message = text)
    }

    private fun goLive() {
        recorder.method = session.report!!.mileageMethod
        recorder.estimated = !store.settings.value.calibrated
        recorder.simulated = _connection.value.simulated
        tracker.method = recorder.method
        say("")
        session.startLive()
        ticker?.cancel()
        ticker = scope.launch {
            var lastSecond = 0L
            while (true) {
                val now = System.currentTimeMillis()
                val record = now - lastSecond >= 990
                if (record) lastSecond = now
                tracker.tick(now, record)
                // Parked for long: stop asking the adapter, for the sake of both batteries.
                if (ignitionOffSince?.let { now - it > IGNITION_OFF_LIMIT_MS } == true) {
                    scope.launch { finish("Ignition off for 30 minutes, so the app disconnected.") }
                    return@launch
                }
                delay(200)
            }
        }
    }

    private suspend fun finish(message: String?) {
        ticker?.cancelAndJoin()
        ticker = null
        tracker.reset(System.currentTimeMillis())
        session.disconnect()
        simulator = null
        _connection.value = _connection.value.copy(status = SessionStatus.DISCONNECTED, active = false, simulated = false, message = message)
        log.flush()
    }

    // ---- SessionEvents ----

    override fun onStatus(s: SessionStatus) {
        log.info("status: $s")
        // Ignition off still counts as connected: the readings stop, so the trip ends as an engine-off.
        if (s == SessionStatus.LIVE || s == SessionStatus.IGNITION_OFF) tracker.connected = true
        if (s == SessionStatus.RECOVERING || s == SessionStatus.LOST) tracker.connected = false
        ignitionOffSince = if (s == SessionStatus.IGNITION_OFF) ignitionOffSince ?: System.currentTimeMillis() else null
        if (s != SessionStatus.DISCONNECTED) _connection.value = _connection.value.copy(status = s)
        if (s == SessionStatus.LOST) scope.launch { finish("The adapter is out of reach. Open the app or tap Connect to try again.") }
    }

    override fun onReading(r: Reading) = tracker.onReading(r)

    override fun onLog(dir: LogDir, text: String) = log.add(dir, text)

    fun onLocation(lat: Double, lon: Double) {
        scope.launch { tracker.onLocation(lat, lon, System.currentTimeMillis()) }
    }

    // ---- TripEvents ----

    override fun onStart(trip: Trip) = write { dao.saveTrip(trip) }

    override fun onProgress(trip: Trip, samples: List<Sample>) = write { dao.saveProgress(trip, samples) }

    override fun onEnd(trip: Trip, samples: List<Sample>, gearObservations: List<Double>) = write {
        dao.saveProgress(trip, samples)
        addTotals(trip, gearObservations)
    }

    override fun onHarsh(type: AlertType, kmhPerS: Double, time: Long, tripId: Long) = tracker.raise(AlertEvent(time, type, kmhPerS), tripId)

    /** Simulated drives never touch the car's own totals, calibration or gears. */
    private fun addTotals(t: Trip, gearObservations: List<Double>) {
        if (t.simulated) return
        store.update { s ->
            val obs = (s.gearObservations + gearObservations).takeLast(3000)
            s.copy(
                rawLitresTotal = s.rawLitresTotal + t.fuelRawL,
                distanceTotalKm = s.distanceTotalKm + t.distanceKm,
                gearObservations = obs,
                gearRatios = learnRatios(obs, s.gearRatios),
            )
        }
    }

    private fun onAlert(a: AlertEvent, tripId: Long?) {
        write { dao.addAlert(AlertRecord(time = a.time, type = a.type.id, value = a.value, tripId = tripId)) }
        if (a.type != AlertType.HARSH_BRAKE && a.type != AlertType.HARSH_ACCEL) notifyAlert(a)
    }

    // ---- Fault codes ----

    /** Reads and saves the codes, before anything can clear them. */
    suspend fun readFaults(): FaultSnapshot = withContext(dispatcher) { session.readFaults().also { dao.addFault(it) } }

    suspend fun clearFaults(): FaultSnapshot = withContext(dispatcher) {
        session.clearFaults(userConfirmed = true)
        session.readFaults().also { dao.addFault(it) }
    }

    companion object {
        const val IGNITION_OFF_LIMIT_MS = 30 * 60_000L
    }
}
