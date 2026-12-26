package com.seltos.obd.data

import androidx.room.withTransaction
import com.seltos.obd.AppJson
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.decodeFromStream
import java.io.InputStream
import java.io.OutputStream
import java.time.Instant

// Export and import a backup. The same file format as the website (web/src/data/backup.ts), in both directions.

@Serializable
data class Backup(
    val format: String = "",
    val version: Int = 0,
    val createdAt: String = "",
    val includesLocation: Boolean = false,
    val trips: List<Trip> = emptyList(),
    val samples: List<Sample> = emptyList(),
    val refuels: List<Refuel> = emptyList(),
    val faults: List<FaultSnapshot> = emptyList(),
    val alerts: List<AlertRecord> = emptyList(),
    val reminders: List<JsonObject> = emptyList(),
    val settings: AppSettings? = null,
)

private const val FORMAT = "seltos-obd-backup"

/** Written trip by trip: a year of samples does not fit in memory as one text. */
suspend fun writeBackup(db: ObdDb, store: SettingsStore, location: Boolean, out: OutputStream) {
    val dao = db.dao()
    // A trip still being recorded waits for the next backup: imports skip known ids, so half a trip would stay half.
    val trips = dao.allTrips().filter { it.end != null }
    val rest = Backup(
        format = FORMAT,
        version = 1,
        createdAt = Instant.now().toString(),
        includesLocation = location,
        trips = trips,
        refuels = dao.allRefuels(),
        faults = dao.allFaults(),
        alerts = dao.allAlerts(),
        reminders = store.device.value.reminders,
        settings = store.settings.value,
    )
    val (before, after) = AppJson.encodeToString(rest).split("\"samples\":[]", limit = 2)
    val w = out.bufferedWriter()
    w.write(before)
    w.write("\"samples\":[")
    var first = true
    for (t in trips) {
        for (s in dao.samples(t.id)) {
            if (!first) w.write(",")
            first = false
            w.write(AppJson.encodeToString(if (location) s else s.copy(lat = null, lon = null)))
        }
    }
    w.write("]")
    w.write(after)
    w.flush()
}

@OptIn(ExperimentalSerializationApi::class)
fun readBackup(input: InputStream): Backup {
    val b = try {
        AppJson.decodeFromStream<Backup>(input)
    } catch (e: IllegalArgumentException) {
        throw Exception("This file is not a Seltos OBD backup.", e)
    }
    if (b.format != FORMAT || b.version != 1) throw Exception("This file is not a Seltos OBD backup.")
    return b
}

data class ImportResult(val trips: Int, val skipped: Int, val refuels: Int, val settingsRestored: Boolean)

/** Trips are matched by id, so importing the same file twice adds nothing. */
suspend fun importBackup(db: ObdDb, store: SettingsStore, b: Backup): ImportResult {
    val dao = db.dao()
    val old = dao.allTrips()
    val known = old.map { it.id }.toSet()
    val trips = b.trips.filter { it.id !in known && it.end != null }.distinctBy { it.id }
    val ids = trips.map { it.id }.toSet()
    val oldRefuels = dao.allRefuels().map { it.date to it.litres }.toSet()
    val refuels = b.refuels.filter { (it.date to it.litres) !in oldRefuels }
    val oldFaults = dao.allFaults().map { it.time }.toSet()
    val oldAlerts = dao.allAlerts().map { it.time to it.type }.toSet()
    db.withTransaction {
        trips.forEach { dao.saveTrip(it) }
        b.samples.filter { it.tripId in ids }.chunked(2000).forEach { dao.addSamples(it) }
        refuels.forEach { dao.addRefuel(it) }
        b.faults.filter { it.time !in oldFaults }.forEach { dao.addFault(it) }
        b.alerts.filter { (it.time to it.type) !in oldAlerts }.forEach { dao.addAlert(it) }
    }
    val oldReminders = store.device.value.reminders.map { it["id"] }.toSet()
    store.updateDevice { d -> d.copy(reminders = d.reminders + b.reminders.filter { it["id"] !in oldReminders }) }
    // Settings only on a phone with no drives yet, so an import never replaces its own calibration. Simulated ones do not count.
    val settings = b.settings?.takeIf { old.all { it.simulated } }
    if (settings != null) store.update { settings }
    return ImportResult(trips.size, b.trips.size - trips.size, refuels.size, settings != null)
}
