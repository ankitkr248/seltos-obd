package com.seltos.obd.obd

import com.seltos.obd.Shared
import com.seltos.obd.elm.hexToBytes

/** Two bytes -> "P0301". Null for the 0000 filler. */
fun decodeDtcBytes(b1: Int, b2: Int): String? {
    if (b1 == 0 && b2 == 0) return null
    val rest = ((b1 and 0x0f) shl 8) or b2
    return "${"PCBU"[(b1 shr 6) and 3]}${(b1 shr 4) and 3}${rest.toString(16).uppercase().padStart(3, '0')}"
}

/**
 * Parses a service 03 / 07 / 0A reply. CAN replies carry a count byte after the service byte; older protocols do not.
 * `can` null: even length means CAN.
 */
fun parseDtcData(data: List<Int>, can: Boolean?): List<String> {
    if (data.isEmpty()) return emptyList()
    val start = if (can ?: (data.size % 2 == 0)) 2 else 1
    return data.drop(start).chunked(2).filter { it.size == 2 }.mapNotNull { decodeDtcBytes(it[0], it[1]) }
}

fun parseDtcReplyHex(hex: String, can: Boolean?): List<String> = parseDtcData(hexToBytes(hex), can)

fun explainDtc(code: String): String {
    val d = Shared.dtc
    d.codes[code]?.let { return it }
    val group = d.groups[code.take(2)] ?: d.groups[code.take(1)] ?: "Unknown fault group."
    return d.subsystems[code.take(3)]?.let { "$group Area: $it" } ?: group
}
