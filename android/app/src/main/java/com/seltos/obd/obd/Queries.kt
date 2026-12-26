package com.seltos.obd.obd

import com.seltos.obd.Shared
import com.seltos.obd.elm.EcuMessage
import com.seltos.obd.elm.ElmClient
import com.seltos.obd.elm.ProtocolKind
import com.seltos.obd.elm.ReplyKind
import com.seltos.obd.elm.parseFrames
import com.seltos.obd.elm.selectEngineMessage
import kotlinx.serialization.Serializable

// Read-only requests built on ElmClient. Shared by the compatibility check, the live poller and the faults screen.

sealed interface QueryResult {
    data class Ok(val data: List<Int>) : QueryResult
    data object NoData : QueryResult

    /** A reply arrived but did not match the request (stale reply after a timeout). */
    data object Mismatch : QueryResult
    data class Error(val kind: ReplyKind) : QueryResult
}

private fun messages(client: ElmClient, lines: List<String>) = parseFrames(lines, client.headers, client.protocol)

/** Sends a request and returns the engine computer's data bytes after the reply prefix. */
suspend fun request(client: ElmClient, command: String, vararg prefix: Int): QueryResult {
    val reply = client.send(command)
    if (reply.kind == ReplyKind.NODATA) return QueryResult.NoData
    if (reply.kind != ReplyKind.OK) return QueryResult.Error(reply.kind)
    val msg = selectEngineMessage(messages(client, reply.lines)) { d -> prefix.indices.all { d.getOrNull(it) == prefix[it] } }
        ?: return QueryResult.Mismatch
    return QueryResult.Ok(msg.data.drop(prefix.size))
}

suspend fun queryPid(client: ElmClient, pid: String) = request(client, "01$pid", 0x41, pid.toInt(16))

suspend fun readPid(client: ElmClient, pid: String): Reading? {
    val def = Shared.pidByHex[pid] ?: return null
    return (queryPid(client, pid) as? QueryResult.Ok)?.let { decodePid(def, it.data) }
}

/** Walks 0100, 0120, ... stopping when a block says the next one does not exist. Null: service 01 not available. */
suspend fun readSupportedPids(client: ElmClient): Set<String>? {
    val pids = sortedSetOf<String>()
    var any = false
    for (block in Shared.supportBlocks) {
        val r = queryPid(client, block) as? QueryResult.Ok ?: break
        any = true
        val (found, next) = parseSupportedPids(block.toInt(16), r.data)
        pids += found
        if (!next) break
    }
    return pids.takeIf { any }
}

suspend fun readVin(client: ElmClient): String? {
    val reply = client.send("0902", maxOf(client.timeoutMs, 3000))
    return if (reply.kind == ReplyKind.OK) vinFromMessages(messages(client, reply.lines)) else null
}

/** Handles CAN (one joined message) and older protocols (one line per 4 characters). */
fun vinFromMessages(msgs: List<EcuMessage>): String? {
    val vin = msgs.filter { it.data.getOrNull(0) == 0x49 && it.data.getOrNull(1) == 0x02 }
    val ecu = selectEngineMessage(vin)?.ecu ?: return null
    val own = vin.filter { it.ecu == ecu }
    val bytes = if (own.size == 1 && own[0].data.size >= 20) own[0].data.drop(3)
    else own.sortedBy { it.data.getOrElse(2) { 0 } }.flatMap { it.data.drop(3) }
    val text = bytes.filter { it in 0x20..0x7e }.map { it.toChar() }.joinToString("").trim()
    return text.takeIf { it.length >= 11 }?.takeLast(17)
}

suspend fun readDtcs(client: ElmClient, service: String): List<String> {
    val reply = client.send(service)
    if (reply.kind != ReplyKind.OK) return emptyList()
    val can = when (client.protocol) {
        ProtocolKind.CAN11, ProtocolKind.CAN29 -> true
        ProtocolKind.LEGACY -> false
        ProtocolKind.UNKNOWN -> null
    }
    val answer = service.toInt(16) + 0x40
    return messages(client, reply.lines).filter { it.data.firstOrNull() == answer }.flatMap { parseDtcData(it.data, can) }.distinct()
}

@Serializable data class FreezeValue(val pid: String, val name: String, val unit: String, val value: Double)

@Serializable data class FreezeFrame(val code: String? = null, val values: List<FreezeValue> = emptyList())

private val FREEZE_PIDS = listOf("04", "05", "06", "07", "0B", "0C", "0D", "0F", "11")

suspend fun readFreezeFrame(client: ElmClient, supported: Set<String>): FreezeFrame? {
    val first = request(client, "020200", 0x42, 0x02, 0x00) as? QueryResult.Ok ?: return null
    if (first.data.size < 2) return null
    val code = decodeDtcBytes(first.data[0], first.data[1]) ?: return null
    val values = FREEZE_PIDS.filter { supported.isEmpty() || it in supported }.mapNotNull { pid ->
        val r = request(client, "02${pid}00", 0x42, pid.toInt(16), 0x00) as? QueryResult.Ok
        val def = Shared.pidByHex[pid]
        if (r == null || def == null) null else decodePid(def, r.data)?.let { FreezeValue(pid, def.name, def.unit, it.value) }
    }
    return FreezeFrame(code, values)
}

private val VOLTS = Regex("(\\d+(?:\\.\\d+)?)\\s*V?$", RegexOption.IGNORE_CASE)

/** Adapter-measured battery voltage, e.g. "12.6V". */
suspend fun readBatteryVoltage(client: ElmClient): Double? {
    val reply = client.send("ATRV")
    if (reply.kind != ReplyKind.OK) return null
    return reply.lines.firstNotNullOfOrNull { VOLTS.find(it)?.groupValues?.get(1)?.toDoubleOrNull() }
}

/** Service 22 F40C fallback (PLAN section 5, step 6). */
suspend fun readRpmService22(client: ElmClient): Double? {
    val r = request(client, "22F40C", 0x62, 0xf4, 0x0c) as? QueryResult.Ok ?: return null
    return if (r.data.size < 2) null else (256 * r.data[0] + r.data[1]) / 4.0
}
