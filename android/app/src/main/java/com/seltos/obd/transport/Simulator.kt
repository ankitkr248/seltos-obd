package com.seltos.obd.transport

import com.seltos.obd.elm.bytesToHex
import com.seltos.obd.elm.compact
import com.seltos.obd.elm.hex2
import com.seltos.obd.elm.hexToBytes
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.Locale
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.random.Random

/** Scenarios for the simulated Seltos (PLAN.md section 9), the same as the website's. */
enum class Scenario(
    val label: String,
    /** Target speed in km/h at virtual time t (s). */
    val targetSpeed: (Double) -> Double,
    val startCoolant: Double = 88.0,
    val coolantTarget: Double = 90.0,
    val coolantRise: Double = 0.3,
    /** The driver lifts off in gear (fuel cut). */
    val coasting: (Double) -> Boolean = { false },
    val engineStartAt: Double = 0.0,
    val weakBattery: Boolean = false,
    val fault: Boolean = false,
    /** The adapter stops answering. */
    val silent: ClosedFloatingPointRange<Double>? = null,
    /** The adapter answers, the car does not. */
    val ignitionOff: ClosedFloatingPointRange<Double>? = null,
    val slowClone: Boolean = false,
    /** ATSP0 always ends in UNABLE TO CONNECT; ATSP6 works. */
    val brokenSearch: Boolean = false,
    /** Coolant on PID 67 only, as the real 2026 Seltos (26 Dec 2026 test). */
    val coolant67: Boolean = false,
    val unsupported: Boolean = false,
) {
    CITY("City traffic", ::city),
    COLD_START("Cold start", { if (it < 60) 0.0 else city(it - 60) }, startCoolant = 22.0, coolantRise = 0.6),
    HIGHWAY("Highway", { if (it < 30) it / 30 * 95 else 95 + 5 * sin(it / 10) }, startCoolant = 90.0, coolantTarget = 92.0),
    COASTING(
        "Coasting", { t -> (t % 40).let { if (it < 15) min(70.0, 25 + it * 5) else 70 - (it - 15) / 25 * 45 } },
        startCoolant = 90.0, coasting = { it % 40 >= 15 },
    ),
    OVERHEATING("Overheating", ::city, startCoolant = 100.0, coolantTarget = 125.0, coolantRise = 0.25),
    WEAK_BATTERY("Weak battery", { if (it < 30) 0.0 else city(it - 30) }, startCoolant = 30.0, coolantRise = 0.4, engineStartAt = 20.0, weakBattery = true),
    FAULT("Fault P0301", ::city, fault = true),
    LOST_CONNECTION("Lost connection", { if (it < 30) it / 30 * 95 else 95.0 }, startCoolant = 90.0, coolantTarget = 92.0, silent = 20.0..35.0),
    SLOW_CLONE("Slow clone", ::city, slowClone = true),
    BROKEN_SEARCH("Clone with broken auto search", ::city, slowClone = true, brokenSearch = true),
    SELTOS_2026("Seltos 2026 (as tested)", ::city, slowClone = true, coolant67 = true),
    IGNITION_OFF("Ignition off and on again", ::city, ignitionOff = 20.0..50.0),
    UNSUPPORTED("Unsupported car", { 0.0 }, startCoolant = 30.0, coolantTarget = 30.0, unsupported = true),
}

/** 0 -> 45 km/h, cruise, slow down, stop. 45 s loop. */
private fun city(t: Double): Double {
    val p = t % 45
    return when {
        p < 12 -> p / 12 * 45
        p < 27 -> 45 + 5 * sin(p)
        p < 35 -> 45 * (1 - (p - 27) / 8)
        else -> 0.0
    }
}

// A little different from vehicle.json's starting guesses, so the ratio learning has something to learn.
private val RPM_PER_KMH = listOf(123.3, 66.7, 43.9, 33.1, 27.1, 22.3)
private val SHIFT_UP = listOf(17, 30, 45, 60, 80)
private const val CLOSED = 15.7
private const val BARO = 99.0
private const val VIN = "SIMSELTOS26000001"
private val BASE_PIDS = listOf(0x01, 0x03, 0x04, 0x05, 0x06, 0x07, 0x0B, 0x0C, 0x0D, 0x0F, 0x11, 0x1F, 0x2F, 0x31, 0x33, 0x42, 0x44, 0x46)

/** A simulated Seltos behind a simulated ELM327, answering raw text so the real parser is exercised too. */
class Simulator(
    val scenario: Scenario,
    private val scope: CoroutineScope,
    private val latencyMs: Long = if (scenario.slowClone) 180 else 70,
    private val timeScale: Double = 1.0,
    seed: Int = 1,
) : Transport {
    override val name = "Simulated Seltos: ${scenario.label}"
    override val simulated = true
    override var onData: ((String) -> Unit)? = null
    override var onLost: ((String) -> Unit)? = null
    override var isOpen = false
        private set

    private val rand = Random(seed)
    private var startNano: Long? = null
    private var reply: Job? = null
    private val virtualTime get() = startNano?.let { (System.nanoTime() - it) / 1e9 * timeScale } ?: 0.0

    // Adapter settings, reset by ATZ.
    private var echo = true
    private var spaces = true
    private var headers = false
    private var linefeeds = true
    private var searched = false
    private var protocol = "0" // the simulated car talks on 6

    // Car state
    private var t = 0.0
    private var engineOn = false
    private var speed = 0.0
    private var gear = 0
    private var rpm = 0.0
    private var throttle = CLOSED
    private var map = BARO
    private var load = 0.0
    private var coolant = scenario.startCoolant
    private var iat = 32.0
    private var battery = 12.5
    private var fuelLevel = 62.0
    private var runTime = 0.0
    private var sinceClear = if (scenario.fault) 412 else 6120
    private var lambda = 1.0
    private var stft = 0.0
    private var fuelStatus = 0
    private var dtcs = if (scenario.fault) listOf("P0301") else emptyList()
    private val permanent = dtcs
    private var cleared = false
    private val supported = if (scenario.coolant67) BASE_PIDS - 0x05 + 0x67 else BASE_PIDS

    /** Lets the user switch the engine off (ignition stays on), e.g. before clearing codes. */
    var manualEngine: Boolean? = null

    override suspend fun open() {
        if (startNano == null) startNano = System.nanoTime()
        isOpen = true
    }

    override suspend fun close() {
        isOpen = false
        reply?.cancel()
    }

    override suspend fun write(text: String) {
        check(isOpen) { "Simulator is closed" }
        val cmd = text.trimEnd('\r')
        if (scenario.silent?.contains(virtualTime) == true) return // the adapter has gone quiet
        val eol = if (linefeeds) "\r\n" else "\r"
        val echoed = if (echo) cmd + eol else ""
        val out = echoed + respond(compact(cmd)).joinToString("") { it + eol } + eol + ">"
        reply = scope.launch {
            delay(latencyMs)
            if (isOpen) onData?.invoke(out)
        }
    }

    private fun respond(cmd: String): List<String> {
        if (cmd.startsWith("AT")) return respondAt(cmd)
        if (scenario.ignitionOff?.contains(virtualTime) == true) return listOf("NO DATA")
        val prefix = mutableListOf<String>()
        if (protocol == "0") {
            if (!searched) prefix += "SEARCHING..."
            if (scenario.unsupported || scenario.brokenSearch) return prefix + "UNABLE TO CONNECT"
        } else if (protocol != "6" || scenario.unsupported) {
            // Wrong protocol set by hand, as a real adapter answers it.
            return listOf(if (protocol in listOf("3", "4", "5")) "BUS INIT: ...ERROR" else if (protocol == "8") "CAN ERROR" else "NO DATA")
        }
        searched = true
        updateCar()
        val data = ecu(hexToBytes(cmd)) ?: return prefix + "NO DATA"
        // A second computer also answers the supported-PIDs request, as real cars do.
        val second = if (cmd == "0100") can("7EB", listOf(0x41, 0x00, 0x80, 0x00, 0x00, 0x01)) else emptyList()
        return second + prefix + can("7E8", data)
    }

    private fun respondAt(cmd: String): List<String> {
        val version = if (scenario.slowClone) "ELM327 v2.1" else "ELM327 v1.5"
        when (cmd) {
            "ATZ" -> {
                echo = true
                spaces = true
                headers = false
                linefeeds = true
                searched = false
                protocol = "0"
                return listOf("", version)
            }
            "ATI" -> return listOf(version)
            "ATE0" -> echo = false
            "ATL0" -> linefeeds = false
            "ATS0" -> spaces = false
            "ATH1" -> headers = true
            "ATAT1" -> if (scenario.slowClone) return listOf("?")
            "ATDPN" -> return listOf(if (protocol != "0") protocol else if (searched && !scenario.unsupported) "A6" else "A0")
            "ATRV" -> {
                updateCar()
                return listOf(String.format(Locale.US, "%.1fV", battery))
            }
            else -> {
                if (!Regex("^ATSP[0-9]$").matches(cmd)) return listOf("?")
                protocol = cmd.takeLast(1)
                searched = protocol != "0"
            }
        }
        return listOf("OK")
    }

    private fun can(header: String, data: List<Int>): List<String> {
        fun hex(b: List<Int>) = if (spaces) b.joinToString(" ") { hex2(it) } else bytesToHex(b)
        fun frame(f: List<Int>) = (if (spaces) "$header " else header) + hex(f + List(max(0, 8 - f.size)) { 0xaa })
        if (data.size <= 7) return listOf(if (headers) frame(listOf(data.size) + data) else hex(data))
        // Multi-frame (ISO-TP): the first frame carries 6 bytes, the next ones 7 each.
        val rest = data.drop(6).chunked(7)
        if (headers) {
            return listOf(frame(listOf(0x10 or (data.size shr 8), data.size and 0xff) + data.take(6))) +
                rest.mapIndexed { i, c -> frame(listOf(0x20 or ((i + 1) and 0x0f)) + c) }
        }
        return listOf(data.size.toString(16).uppercase().padStart(3, '0'), "0:" + hex(data.take(6))) +
            rest.mapIndexed { i, c -> "${((i + 1) and 0x0f).toString(16).uppercase()}:" + hex(c) }
    }

    private fun ecu(b: List<Int>): List<Int>? = when (b[0]) {
        0x01 -> pid(b[1])?.let { listOf(0x41, b[1]) + it }
        0x02 -> freeze(b)
        0x03 -> listOf(0x43, dtcs.size) + dtcs.flatMap(::encode)
        0x07 -> listOf(0x47, dtcs.size) + dtcs.flatMap(::encode)
        0x0a -> listOf(0x4a, permanent.size) + permanent.flatMap(::encode)
        0x04 -> if (engineOn) {
            listOf(0x7f, 0x04, 0x22) // conditions not correct
        } else {
            // Permanent codes stay until the car re-tests itself.
            dtcs = emptyList()
            sinceClear = 0
            cleared = true
            listOf(0x44)
        }
        0x09 -> if (b[1] == 0x02) listOf(0x49, 0x02, 0x01) + VIN.map { it.code } else null
        0x22 -> pid(b[2])?.let { listOf(0x62, 0xf4, b[2]) + it }
        else -> null
    }

    private fun freeze(b: List<Int>): List<Int>? {
        if (dtcs.isEmpty()) return null
        val v = when (b[1]) {
            0x02 -> encode(dtcs[0])
            0x04 -> listOf(66)
            0x05 -> listOf(128)
            0x06 -> listOf(136)
            0x07 -> listOf(131)
            0x0B -> listOf(36)
            0x0C -> u16(780 * 4.0)
            0x0D -> listOf(0)
            0x0F -> listOf(78)
            0x11 -> listOf(40)
            else -> return null
        }
        return listOf(0x42, b[1], b.getOrElse(2) { 0 }) + v
    }

    private fun encode(code: String): List<Int> {
        val rest = code.drop(2).toInt(16)
        return listOf(("PCBU".indexOf(code[0]) shl 6) or (code[1].digitToInt() shl 4) or (rest shr 8), rest and 0xff)
    }

    private fun u16(v: Double): List<Int> = v.roundToInt().coerceIn(0, 65535).let { listOf(it shr 8, it and 0xff) }
    private fun u8(v: Double) = listOf(v.roundToInt().coerceIn(0, 255))

    private fun pid(p: Int): List<Int>? {
        if (p % 0x20 == 0) {
            if (p > supported.max()) return null
            val mask = IntArray(4)
            fun set(x: Int) = (x - p - 1).let { if (it in 0..31) mask[it / 8] = mask[it / 8] or (0x80 shr (it % 8)) }
            supported.forEach(::set)
            if (supported.max() > p + 0x20) set(p + 0x20)
            return mask.toList()
        }
        if (p !in supported) return null
        return when (p) {
            0x01 -> listOf((if (dtcs.isEmpty()) 0 else 0x80) or dtcs.size, if (cleared) 0x77 else 0x07, 0x65, if (cleared) 0x65 else 0)
            0x03 -> listOf(fuelStatus, 0)
            0x04 -> u8(load * 2.55)
            0x05 -> u8(coolant + 40)
            0x67 -> listOf(1) + u8(coolant + 40) + 0
            0x06 -> u8((stft + 100) * 1.28)
            0x07 -> u8((if (scenario.fault) 104.7 else 101.6) * 1.28)
            0x0B -> u8(map)
            0x0C -> u16(rpm * 4)
            0x0D -> u8(speed)
            0x0F -> u8(iat + 40)
            0x11 -> u8(throttle * 2.55)
            0x1F -> u16(runTime)
            0x2F -> u8(fuelLevel * 2.55)
            0x31 -> u16(sinceClear.toDouble())
            0x33 -> u8(BARO)
            0x42 -> u16((battery - 0.1) * 1000)
            0x44 -> u16(lambda * 32768)
            0x46 -> u8(70.0)
            else -> null
        }
    }

    private fun updateCar() {
        val target = virtualTime
        // Small steps so long gaps still integrate sensibly.
        while (t < target) {
            val dt = min(0.5, target - t)
            t = if (target - t <= 0.5) target else t + dt
            step(dt)
        }
    }

    private fun noise(amp: Double) = (rand.nextDouble() - 0.5) * 2 * amp

    private fun step(dt: Double) {
        val s = scenario
        engineOn = manualEngine ?: (!s.unsupported && t >= s.engineStartAt)
        if (!engineOn) {
            speed = max(0.0, speed - 6 * dt)
            gear = 0
            rpm = 0.0
            throttle = CLOSED
            map = BARO
            load = 0.0
            fuelStatus = 0
            battery = (if (s.weakBattery) 11.6 else 12.5) + noise(0.03)
            return
        }
        runTime += dt
        val coast = s.coasting(t)
        val diff = s.targetSpeed(t) - speed
        speed = (speed + diff.coerceIn(-4 * dt, 3 * dt)).coerceIn(0.0, 200.0)
        val accelerating = diff > 1
        // Gear: up/down by speed, held in 4th while coasting.
        gear = if (speed < 2) 0 else if (coast && gear >= 3) min(gear, 4) else SHIFT_UP.count { speed >= it } + 1
        val idle = max(750.0, if (coolant < 60) 1150 - (coolant - 20) * 10 else 750.0)
        var r = if (gear > 0) speed * RPM_PER_KMH[gear - 1] else idle
        if (gear > 0 && r < 800) {
            gear = 0 // clutch down
            r = idle
        }
        rpm = (r + noise(8.0) + if (s.fault && gear == 0) noise(60.0) else 0.0).coerceIn(0.0, 7000.0)
        val fuelCut = (coast || diff < -1) && gear > 0 && rpm > 1300
        throttle = CLOSED + when {
            gear == 0 -> 0.4
            fuelCut -> 0.0
            accelerating -> 18 + noise(2.0)
            else -> 6 + speed * 0.08 + noise(0.5)
        }
        map = when {
            gear == 0 -> 33 + noise(1.0)
            fuelCut -> 24 + noise(1.0)
            else -> (35 + speed * 0.25 + (if (accelerating) 25 else 0) + noise(1.5)).coerceIn(20.0, 98.0)
        }
        load = (map / BARO * 85).coerceIn(0.0, 100.0)
        fuelStatus = if (coolant < 40) 1 else if (fuelCut) 4 else 2
        lambda = if (coolant < 40) 0.95 else 1.0
        stft = noise(3.0) + if (s.fault) 5 else 0
        if (coolant < s.coolantTarget) coolant = min(s.coolantTarget, coolant + s.coolantRise * dt)
        iat += (38 + (if (speed < 5) 6 else 0) - iat) * min(1.0, 0.05 * dt)
        battery = (if (s.weakBattery) 12.1 else 14.0 + 0.2 * sin(t / 30)) + noise(0.03)
        fuelLevel = max(0.0, fuelLevel - 0.0015 * dt)
    }
}
