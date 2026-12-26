package com.seltos.obd.elm

// Turns raw ELM327 text into clean lines, an error kind, and per-computer messages. Mirrors web/src/elm/parser.ts.

enum class ProtocolKind { CAN11, CAN29, LEGACY, UNKNOWN }

enum class ReplyKind(val id: String) {
    OK("ok"), NODATA("nodata"), UNABLE("unable"), CAN_ERROR("canError"), BUFFER_FULL("bufferFull"),
    STOPPED("stopped"), UNKNOWN("unknown"), BUS_ERROR("busError"),
}

/** `lines`: with echo, prompts, SEARCHING... and error lines removed. */
data class CleanReply(val command: String, val kind: ReplyKind, val lines: List<String>, val errorText: String? = null) {
    val answered get() = kind == ReplyKind.OK && lines.isNotEmpty()
    val describe get() = errorText ?: kind.id
}

/** `ecu`: header of the sending computer, e.g. 7E8. Empty when headers are off. */
data class EcuMessage(val ecu: String, val data: List<Int>)

val PROTOCOL_NAMES = mapOf(
    "0" to "Automatic (none found)",
    "1" to "SAE J1850 PWM",
    "2" to "SAE J1850 VPW",
    "3" to "ISO 9141-2",
    "4" to "ISO 14230-4 KWP (5 baud init)",
    "5" to "ISO 14230-4 KWP (fast init)",
    "6" to "ISO 15765-4 CAN (11 bit, 500 kbaud)",
    "7" to "ISO 15765-4 CAN (29 bit, 500 kbaud)",
    "8" to "ISO 15765-4 CAN (11 bit, 250 kbaud)",
    "9" to "ISO 15765-4 CAN (29 bit, 250 kbaud)",
    "A" to "SAE J1939 CAN",
    "B" to "User1 CAN",
    "C" to "User2 CAN",
)

fun protocolKind(n: String?): ProtocolKind = when (n?.uppercase()) {
    "6", "8", "B", "C" -> ProtocolKind.CAN11
    "7", "9", "A" -> ProtocolKind.CAN29
    "1", "2", "3", "4", "5" -> ProtocolKind.LEGACY
    else -> ProtocolKind.UNKNOWN
}

private val DPN = Regex("^A?([0-9A-C])$", RegexOption.IGNORE_CASE)

/** Parses an ATDPN reply such as "A6" or "6". */
fun parseProtocolNumber(lines: List<String>): String? =
    lines.firstNotNullOfOrNull { DPN.find(it.trim())?.groupValues?.get(1)?.uppercase() }

private val ERRORS = listOf(
    Regex("^NO ?DATA$") to ReplyKind.NODATA,
    Regex("UNABLE TO CONNECT") to ReplyKind.UNABLE,
    Regex("^CAN ERROR$") to ReplyKind.CAN_ERROR,
    Regex("^BUFFER FULL$") to ReplyKind.BUFFER_FULL,
    Regex("^STOPPED$") to ReplyKind.STOPPED,
    Regex("^\\?$") to ReplyKind.UNKNOWN,
    Regex("^BUS INIT ERROR$") to ReplyKind.BUS_ERROR,
    Regex("^(ERROR|BUS ERROR|BUS BUSY|DATA ERROR|<DATA ERROR|<RX ERROR|FB ERROR|LV RESET|ACT ALERT|ERR\\d{2})$") to ReplyKind.BUS_ERROR,
)

private val SPACE = Regex("\\s+")
private val NEWLINES = Regex("[\\r\\n]+")
private val SEARCHING = Regex("^SEARCHING\\.\\.\\.\\s*", RegexOption.IGNORE_CASE)
private val BUS_INIT_ERROR = Regex("^BUS INIT:.*ERROR", RegexOption.IGNORE_CASE)
private val BUS_INIT_OK = Regex("^BUS INIT:\\s*\\.*\\s*(OK)?\\s*", RegexOption.IGNORE_CASE)

fun compact(s: String) = s.replace(SPACE, "").uppercase()

fun cleanReply(raw: String, command: String = ""): CleanReply {
    val cmd = compact(command)
    var lines = raw.replace("\u0000", "").replace(">", "").split(NEWLINES).map { it.trim() }.filter { it.isNotEmpty() }
    // Echo: the first line repeats the command when ATE0 has not taken effect yet.
    if (lines.isNotEmpty() && cmd.isNotEmpty() && compact(lines[0]) == cmd) lines = lines.drop(1)
    lines = lines
        .map { it.replaceFirst(SEARCHING, "") }
        // "BUS INIT: ...OK" is progress, "BUS INIT: ...ERROR" is a failed K-line start-up.
        .map { if (BUS_INIT_ERROR.containsMatchIn(it)) "BUS INIT ERROR" else it.replaceFirst(BUS_INIT_OK, "") }
        .filter { it.isNotEmpty() }

    val data = mutableListOf<String>()
    val errors = mutableListOf<Pair<ReplyKind, String>>()
    for (line in lines) {
        val err = ERRORS.firstOrNull { it.first.containsMatchIn(line.uppercase()) }
        if (err != null) errors += err.second to line else data += line
    }
    // These mean the reply was cut short, so they win even when some data arrived.
    val dominant = errors.firstOrNull { it.first == ReplyKind.STOPPED || it.first == ReplyKind.BUFFER_FULL }
    if (dominant != null) return CleanReply(cmd, dominant.first, data, dominant.second)
    if (data.isEmpty() && errors.isNotEmpty()) return CleanReply(cmd, errors[0].first, emptyList(), errors[0].second)
    return CleanReply(cmd, ReplyKind.OK, data)
}

fun hexToBytes(hex: String): List<Int> = hex.replace(SPACE, "").chunked(2).filter { it.length == 2 }.map { it.toInt(16) }

fun hex2(n: Int): String = n.toString(16).uppercase().padStart(2, '0')

fun bytesToHex(bytes: List<Int>): String = bytes.joinToString("") { hex2(it) }

private fun guessKind(line: String) = when {
    line.length % 2 == 1 -> ProtocolKind.CAN11
    line.startsWith("18DA") || line.startsWith("18DB") -> ProtocolKind.CAN29
    else -> ProtocolKind.LEGACY
}

private val HEX = Regex("^[0-9A-F]+$")
private val LENGTH_LINE = Regex("^[0-9A-F]{3}$")
private val SEGMENT = Regex("^([0-9A-F]):([0-9A-F]*)$")

/** Splits the data lines into one message per computer, joining multi-frame CAN replies. */
fun parseFrames(lines: List<String>, headers: Boolean, protocol: ProtocolKind): List<EcuMessage> =
    if (headers) withHeaders(lines, protocol) else withoutHeaders(lines)

private fun withHeaders(lines: List<String>, protocol: ProtocolKind): List<EcuMessage> {
    val out = mutableListOf<EcuMessage>()
    val multi = LinkedHashMap<String, Pair<Int, MutableList<Int>>>()
    for (raw in lines) {
        val line = compact(raw)
        if (!HEX.matches(line)) continue
        val kind = if (protocol == ProtocolKind.UNKNOWN) guessKind(line) else protocol
        if (kind == ProtocolKind.LEGACY) {
            if (line.length < 10) continue
            out += EcuMessage(line.take(6), hexToBytes(line.drop(6)).dropLast(1)) // last byte is the checksum
            continue
        }
        val h = if (kind == ProtocolKind.CAN29) 8 else 3
        if (line.length < h + 2) continue
        val ecu = line.take(h)
        val bytes = hexToBytes(line.drop(h))
        when (bytes[0] shr 4) {
            0 -> out += EcuMessage(ecu, bytes.drop(1).take(bytes[0] and 0x0f))
            1 -> multi[ecu] = (((bytes[0] and 0x0f) shl 8) or (bytes.getOrElse(1) { 0 })) to bytes.drop(2).toMutableList()
            2 -> multi[ecu]?.second?.addAll(bytes.drop(1))
            // Flow-control frames (type 3) carry no data.
        }
    }
    for ((ecu, m) in multi) out += EcuMessage(ecu, m.second.take(m.first))
    return out
}

private fun withoutHeaders(lines: List<String>): List<EcuMessage> {
    val out = mutableListOf<EcuMessage>()
    var length: Int? = null
    val segments = mutableListOf<Int>()
    var hasSegments = false
    for (raw in lines) {
        val line = compact(raw)
        if (LENGTH_LINE.matches(line)) {
            length = line.toInt(16)
            continue
        }
        val seg = SEGMENT.find(line)
        if (seg != null) {
            // Segment numbers wrap 0..F; keep arrival order, which the adapter preserves.
            hasSegments = true
            segments += hexToBytes(seg.groupValues[2])
            continue
        }
        if (HEX.matches(line) && line.length % 2 == 0) out += EcuMessage("", hexToBytes(line))
    }
    if (hasSegments) out += EcuMessage("", length?.let { segments.take(it) } ?: segments)
    return out
}

/** CAN 11-bit 7E8, CAN 29-bit 18DAF110, or an older-protocol header whose source byte is 10. */
private fun isEngineHeader(ecu: String) = ecu == "7E8" || ecu == "18DAF110" || (ecu.length == 6 && ecu.endsWith("10"))

/** Picks the engine computer's message among those that pass the filter. */
fun selectEngineMessage(messages: List<EcuMessage>, accept: (List<Int>) -> Boolean = { true }): EcuMessage? {
    val ok = messages.filter { accept(it.data) }
    return ok.firstOrNull { isEngineHeader(it.ecu) } ?: ok.minByOrNull { it.ecu }
}
