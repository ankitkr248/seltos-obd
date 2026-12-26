package com.seltos.obd.elm

// Setup sequence from PLAN.md section 4.

data class SetupResult(
    val version: String?,
    val protocolNumber: String?,
    val protocolName: String,
    val protocolKind: ProtocolKind,
    /** True when the first 0100 got real data back. */
    val obdReachable: Boolean,
    val first0100: CleanReply,
    /** Set when the automatic search failed and this protocol was set with ATSPn. */
    val protocolSetByHand: String?,
    val notes: List<String>,
)

data class SetupOptions(
    /** The first 0100 can take long while the adapter searches. Also used for K-line protocols. */
    val firstQueryTimeoutMs: Long = 10_000,
    /** 0100 on a CAN protocol set by hand. */
    val fallbackTimeoutMs: Long = 5_000,
    /** Start with this protocol instead of the automatic search. */
    val startProtocol: String? = null,
    /** Protocol that worked before: tried first when the automatic search fails. */
    val preferProtocol: String? = null,
    /** Only this protocol, no search: for a known car, so polling can start and wait with the ignition off. */
    val fixedProtocol: String? = null,
)

/** Tried one by one when the automatic search fails: CAN first (every BS6 car in India), then K-line. */
val PROTOCOL_FALLBACK = listOf("6", "8", "7", "9", "3", "5", "4")

private val MANUAL = Regex("^[1-9]$")
private fun valid(p: String?) = p?.takeIf { MANUAL.matches(it) }

/** A reply, or a timeout turned into a reply, so the fallback can go on. */
private suspend fun query0100(client: ElmClient, timeoutMs: Long): CleanReply = try {
    client.send("0100", timeoutMs)
} catch (_: ElmTimeoutException) {
    CleanReply("0100", ReplyKind.NODATA, emptyList(), "no reply (timeout)")
}

suspend fun runSetup(client: ElmClient, opts: SetupOptions = SetupOptions()): SetupResult {
    val notes = mutableListOf<String>()
    client.headers = false
    client.protocol = ProtocolKind.UNKNOWN

    val atz = client.send("ATZ", retry = false)
    val version = atz.lines.firstOrNull { it.contains("ELM327", ignoreCase = true) } ?: atz.lines.lastOrNull()

    for (cmd in listOf("ATE0", "ATL0", "ATS0", "ATH1")) {
        val r = client.send(cmd, retry = false)
        if (r.kind != ReplyKind.OK) notes += "$cmd answered ${r.describe}" else if (cmd == "ATH1") client.headers = true
    }
    if (client.send("ATAT1", retry = false).kind == ReplyKind.UNKNOWN) notes += "Adapter does not know ATAT1 (normal for some clones)"

    val fixed = valid(opts.fixedProtocol)
    val start = fixed ?: valid(opts.startProtocol) ?: "0"
    client.send("ATSP$start", retry = false)

    fun timeoutFor(p: String) = if (p.toInt() >= 6) opts.fallbackTimeoutMs else opts.firstQueryTimeoutMs
    val auto = query0100(client, if (fixed != null) timeoutFor(fixed) else opts.firstQueryTimeoutMs)
    var first = auto
    var forced: String? = start.takeIf { it != "0" }

    if (!auto.answered && fixed == null) {
        forced = null
        // Many cheap clones cannot always auto-search, though the car answers fine on a fixed protocol. Order: the
        // protocol that worked last time, the automatic search once more, then every protocol by hand.
        notes += "${if (start == "0") "Automatic search" else "ATSP$start"} answered ${auto.describe}"
        val prefer = valid(opts.preferProtocol)?.takeIf { it != start }
        if (prefer != null) {
            client.send("ATSP$prefer", retry = false)
            val r = query0100(client, timeoutFor(prefer))
            if (r.answered) {
                first = r
                forced = prefer
                notes += "Found with the protocol that worked last time: ${PROTOCOL_NAMES[prefer]} (ATSP$prefer)"
            } else {
                notes += "ATSP$prefer ${PROTOCOL_NAMES[prefer]} (worked last time): ${r.describe}"
                client.send("ATSP$start", retry = false)
            }
        }
        if (forced == null) {
            val again = query0100(client, opts.firstQueryTimeoutMs)
            if (again.answered) {
                first = again
                forced = start.takeIf { it != "0" }
                notes += "The second 0100 answered: the adapter needed a second try"
            } else {
                for (p in PROTOCOL_FALLBACK) {
                    if (p == prefer) continue
                    client.send("ATSP$p", retry = false)
                    val r = query0100(client, timeoutFor(p))
                    if (r.answered) {
                        first = r
                        forced = p
                        notes += "Found by setting the protocol by hand: ${PROTOCOL_NAMES[p]} (ATSP$p)"
                        break
                    }
                    notes += "ATSP$p ${PROTOCOL_NAMES[p]}: ${r.describe}"
                }
                // Back to automatic, so a later retry starts from a clean state.
                if (forced == null) client.send("ATSP0", retry = false)
            }
        }
    }

    val number = parseProtocolNumber(client.send("ATDPN", retry = false).lines)?.takeIf { it != "0" } ?: forced
    client.protocol = protocolKind(number)
    if (!first.answered) notes += "First 0100 answered ${first.describe}"

    return SetupResult(
        version = version,
        protocolNumber = number,
        protocolName = number?.let { PROTOCOL_NAMES[it] ?: "Protocol $it" } ?: "None found",
        protocolKind = client.protocol,
        obdReachable = first.answered,
        first0100 = first,
        protocolSetByHand = if (first.answered || fixed != null) forced else null,
        notes = notes,
    )
}
