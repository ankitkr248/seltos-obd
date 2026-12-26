package com.seltos.obd.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.seltos.obd.App
import com.seltos.obd.data.FaultSnapshot
import com.seltos.obd.obd.AlertType
import com.seltos.obd.obd.explainDtc
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

@Composable
private fun Code(code: String, tone: Tone?, state: String) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(code, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold)
        if (tone != null) Badge(tone, state) else Muted(state)
    }
    Muted(explainDtc(code))
}

@Composable
fun FaultsScreen(app: App) {
    val scope = rememberCoroutineScope()
    val history = remember { app.db.dao().faults() }.collectAsStateWithLifecycle(null).value ?: return
    val c by app.engine.connection.collectAsStateWithLifecycle()
    var fresh by remember { mutableStateOf<FaultSnapshot?>(null) }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<Pair<Tone, String>?>(null) }
    var saved by remember { mutableStateOf(false) }
    var engineOff by remember { mutableStateOf(false) }
    var understood by remember { mutableStateOf(false) }

    fun run(done: String?, block: suspend () -> FaultSnapshot) {
        busy = true
        message = null
        scope.launch {
            try {
                fresh = block()
                if (done != null) message = Tone.GOOD to done
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                message = Tone.BAD to (e.message ?: e.toString())
            } finally {
                busy = false
            }
        }
    }

    val latest = fresh ?: history.firstOrNull()
    Page {
        Card("Codes") {
            Primary(if (busy) "Working…" else "Read codes now", Modifier.fillMaxWidth(), enabled = c.live && !busy) { run(null) { app.engine.readFaults() } }
            if (!c.live) Muted("Connect to read the codes from the car.")
            message?.let { Notice(it.first, it.second) }
            if (latest == null) {
                Muted("No reading saved yet.")
            } else {
                Muted("Read ${dateTime(latest.time)}")
                when (latest.mil) {
                    null -> Badge(Tone.WARN, "Check-engine light unknown")
                    true -> Badge(Tone.BAD, "Check-engine light ON")
                    false -> Badge(Tone.GOOD, "Check-engine light off")
                }
                if (latest.stored.isEmpty() && latest.pending.isEmpty() && latest.permanent.isEmpty()) Text("No fault codes.")
                for (x in latest.stored) Code(x, Tone.BAD, "Active")
                for (x in latest.pending - latest.stored.toSet()) Code(x, Tone.WARN, "Pending: seen once, not confirmed yet")
                for (x in latest.permanent - latest.stored.toSet() - latest.pending.toSet()) Code(x, Tone.WARN, "Permanent: clears itself after the car re-tests")
            }
        }
        latest?.freezeFrame?.let { f ->
            Card("Freeze frame${f.code?.let { ", $it" } ?: ""}") {
                Muted("Readings when the fault happened.")
                for (v in f.values) Line(v.name, "${fmt(v.value, if (v.unit == "%") 1 else 0)} ${v.unit}")
            }
        }
        if (latest != null && latest.monitors.isNotEmpty()) {
            Card("Readiness") { for (m in latest.monitors) Line(m.name, if (m.complete) "✓ complete" else "not complete") }
        }
        val now = fresh
        if (c.live && now != null && now.stored.size + now.pending.size > 0) {
            Card("Clear codes") {
                Muted("Clearing also resets emission readiness and may hide a real problem. The codes above are saved on this phone.")
                app.engine.simulator?.let { sim ->
                    var running by remember(sim) { mutableStateOf(sim.manualEngine ?: true) }
                    Secondary("Simulator: switch engine ${if (running) "off" else "on"}") {
                        running = !running
                        sim.manualEngine = running
                    }
                }
                CheckRow("I have noted the codes.", saved) { saved = it }
                CheckRow("The engine is off and the ignition is on.", engineOff) { engineOff = it }
                CheckRow("I understand readiness resets and a real fault may come back.", understood) { understood = it }
                Primary("Clear codes", Modifier.fillMaxWidth(), enabled = saved && engineOff && understood && !busy, danger = true) {
                    saved = false
                    engineOff = false
                    understood = false
                    run("Codes cleared. The car re-tests its readiness monitors over the next drives.") { app.engine.clearFaults() }
                }
            }
        }
        val past = history.flatMap { h -> (h.stored + h.pending + h.permanent).map { it to h.time } }.distinctBy { it.first }
            .filter { (code, _) -> latest == null || code !in latest.stored + latest.pending + latest.permanent }
        if (past.isNotEmpty()) Card("Past codes") { for ((code, time) in past) Code(code, null, "last seen ${dateTime(time)}") }
    }
}

@Composable
fun AlertsScreen(app: App) {
    val alerts = remember { app.db.dao().alerts() }.collectAsStateWithLifecycle(null).value ?: return
    Page {
        if (alerts.isEmpty()) Card("No alerts") { Muted("Hot coolant, battery voltage, high RPM and harsh driving are listed here. The limits are in Settings.") }
        else Card {
            for (a in alerts) {
                val type = AlertType.of(a.type)
                Text(type?.text ?: a.type)
                Muted("${dateTime(a.time)}, ${fmt(a.value, 1)} ${type?.unit.orEmpty()}")
            }
        }
    }
}
