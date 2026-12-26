package com.seltos.obd.elm

// The only commands the app may send to the car (PLAN.md section 4, "Allowed commands").
// Everything else is rejected before it reaches the adapter.

private val ALLOWED_AT =
    setOf("ATZ", "ATE0", "ATL0", "ATS0", "ATH1", "ATAT1", "ATSP0", "ATDPN", "ATRV", "ATI") + (1..9).map { "ATSP$it" }

private val OBD_RULES = listOf(
    Regex("^01[0-9A-F]{2}$"), // live data
    Regex("^02[0-9A-F]{2}([0-9A-F]{2})?$"), // freeze frame
    Regex("^(03|07|0A)$"), // fault codes
    Regex("^09[0-9A-F]{2}$"), // vehicle info
    Regex("^22F4[0-9A-F]{2}$"), // service 22 read
)

class CommandNotAllowedException(reason: String) : Exception(reason)

/** Returns the cleaned command, or throws. */
fun checkCommand(raw: String): String {
    val c = compact(raw)
    if (c.startsWith("AT")) {
        if (c in ALLOWED_AT) return c
        throw CommandNotAllowedException("AT command $c is not on the allowed list")
    }
    if (c == "04") throw CommandNotAllowedException("Clearing codes needs confirmation; use ElmClient.clearCodes()")
    if (OBD_RULES.any { it.matches(c) }) return c
    throw CommandNotAllowedException("$c is not a read-only request on the allowed list")
}
