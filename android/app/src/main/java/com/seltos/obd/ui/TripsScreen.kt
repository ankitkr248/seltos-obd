package com.seltos.obd.ui

import android.content.Context
import android.content.Intent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.background
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.FileProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.seltos.obd.App
import com.seltos.obd.data.Sample
import com.seltos.obd.data.Trip
import com.seltos.obd.trip.averageKmpl
import com.seltos.obd.trip.samplesToCsv
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.osmdroid.config.Configuration
import org.osmdroid.tileprovider.tilesource.TileSourceFactory
import org.osmdroid.util.BoundingBox
import org.osmdroid.util.GeoPoint
import org.osmdroid.views.CustomZoomButtonsController
import org.osmdroid.views.MapView
import org.osmdroid.views.overlay.CopyrightOverlay
import org.osmdroid.views.overlay.Polyline
import java.io.File

@Composable
fun TripsScreen(app: App, open: (Long) -> Unit) {
    val trips = remember { app.db.dao().trips() }.collectAsStateWithLifecycle(null).value ?: return
    val s by app.store.settings.collectAsStateWithLifecycle()
    if (trips.isEmpty()) {
        Page { Card("No trips yet") { Muted("Trips are recorded by themselves when the adapter is connected and the engine runs.") } }
        return
    }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp, 12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        items(trips, key = { it.id }) { t ->
            Card(onClick = { open(t.id) }) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text(dateTime(t.start), Modifier.weight(1f), fontWeight = FontWeight.SemiBold)
                    if (t.end == null) Badge(Tone.GOOD, "Recording") else if (t.simulated) Muted("Simulated")
                }
                Row(Modifier.fillMaxWidth()) {
                    Stat("Distance", "${fmt(t.distanceKm, 1)} km", Modifier.weight(1f), 16.sp)
                    Stat("Time", if (t.end == null) "–" else duration(t.durationS), Modifier.weight(1f), 16.sp)
                    Stat("Mileage", "${mileage(averageKmpl(t.distanceKm, t.fuelL), s.mileageUnit)} ${mileageUnit(s.mileageUnit)}", Modifier.weight(1.2f), 16.sp)
                }
            }
        }
    }
}

/** At most 400 points: the average of each slice of time. A slice without readings breaks the line. */
fun speedLine(samples: List<Sample>): List<Pair<Long, Double?>> {
    if (samples.isEmpty()) return emptyList()
    val from = samples.first().time
    val slice = maxOf(2000L, (samples.last().time - from) / 400 + 1)
    val bySlice = samples.groupBy { (it.time - from) / slice }
    return (0..(samples.last().time - from) / slice).map { i ->
        val v = bySlice[i]?.mapNotNull { it.speed }.orEmpty()
        from + i * slice to if (v.isEmpty()) null else v.average()
    }
}

@Composable
fun TripScreen(app: App, id: Long, close: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val dao = app.db.dao()
    val trip = remember(id) { dao.trip(id) }.collectAsStateWithLifecycle(null).value ?: return
    // Read again when the trip ends, not every few seconds while it records.
    val samples by produceState<List<Sample>?>(null, id, trip.end) { value = dao.samples(id) }
    val s by app.store.settings.collectAsStateWithLifecycle()
    val price = s.fuelPricePerL
    var deleting by remember { mutableStateOf(false) }

    Page {
        Text(if (trip.end == null) "${dateTime(trip.start)}, recording" else "${dateTime(trip.start)} to ${dateTime(trip.end)}", fontWeight = FontWeight.SemiBold)
        if (trip.simulated) Notice(Tone.WARN, "Simulated drive: not counted in your totals.")
        if (trip.incomplete) Notice(Tone.WARN, "Some readings were missing, so distance and fuel may be too low.")
        Card { TripStats(trip, s.mileageUnit, price) }
        val list = samples
        if (list != null) {
            Card("Speed") { LineChart(remember(list) { speedLine(list) }, "Speed", "km/h", C.series[0]) }
            val route = remember(list) { list.filter { it.lat != null && it.lon != null } }
            if (route.size >= 2) Card("Route") { RouteMap(route) }
        }
        if (trip.end != null) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Secondary("Share as CSV") { scope.launch { shareCsv(context, trip, dao.samples(id), location = false) } }
                Primary("Delete", danger = true) { deleting = true }
            }
            Muted("The CSV has the readings, without the route.")
        }
    }
    if (deleting) {
        Confirm("Delete this trip?", "It is removed from this phone. Your calibration stays as it is.", "Delete", onNo = { deleting = false }) {
            deleting = false
            app.scope.launch { dao.deleteTrip(id) }
            close()
        }
    }
}

@Composable
private fun TripStats(t: Trip, unit: String, price: Double) = StatGrid(
    "Distance" to "${fmt(t.distanceKm, 1)} km",
    "Time" to if (t.end == null) "–" else duration(t.durationS),
    "Mileage" + (if (t.estimated) " (estimated)" else "") to "${mileage(averageKmpl(t.distanceKm, t.fuelL), unit)} ${mileageUnit(unit)}",
    "Fuel" to "${fmt(t.fuelL, 2)} L, ${money(t.fuelL * price)}",
    "Top speed" to "${fmt(t.maxSpeed)} km/h",
    "Idle" to duration(t.idleS),
    "City" to duration(t.cityS),
    "Highway" to duration(t.highwayS),
    "Harsh braking" to "${t.harshBrakes}",
    "Harsh acceleration" to "${t.harshAccels}",
    "Hottest coolant" to "${fmt(t.coolantMax)} °C",
    "Charging voltage" to "${fmt(t.chargeV, 1)} V",
)

suspend fun shareCsv(context: Context, trip: Trip, samples: List<Sample>, location: Boolean) {
    val file = withContext(Dispatchers.IO) {
        File(context.cacheDir, "share").apply { mkdirs() }
            .resolve("trip-${local(trip.start).toLocalDateTime().toString().take(16).replace(':', '-')}.csv")
            .apply { writeText(samplesToCsv(samples, location)) }
    }
    shareFile(context, file, "text/csv")
}

fun shareFile(context: Context, file: File, type: String) {
    val uri = FileProvider.getUriForFile(context, "com.seltos.obd.files", file)
    val send = Intent(Intent.ACTION_SEND).setType(type).putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    context.startActivity(Intent.createChooser(send, "Share"))
}

/** The website's speed bands. */
private val BANDS = listOf(30.0 to "Under 30", 60.0 to "30–60", 90.0 to "60–90", Double.POSITIVE_INFINITY to "90 km/h and over")

@Composable
private fun RouteMap(route: List<Sample>) {
    AndroidView(
        factory = { context ->
            Configuration.getInstance().apply {
                userAgentValue = "obd-trip-map/1.0"
                osmdroidBasePath = File(context.cacheDir, "map")
                osmdroidTileCache = File(context.cacheDir, "map/tiles")
            }
            MapView(context).apply {
                setTileSource(TileSourceFactory.MAPNIK)
                setMultiTouchControls(true)
                zoomController.setVisibility(CustomZoomButtonsController.Visibility.ALWAYS)
                // The page scrolls too: a touch on the map belongs to the map.
                setOnTouchListener { v, _ -> v.parent.requestDisallowInterceptTouchEvent(true); false }
                overlays.add(CopyrightOverlay(context))
                fun band(s: Sample) = BANDS.indexOfFirst { (s.speed ?: 0.0) < it.first }
                var part = mutableListOf(route.first())
                fun draw() {
                    if (part.size < 2) return
                    overlays.add(Polyline(this).apply {
                        setPoints(part.map { GeoPoint(it.lat!!, it.lon!!) })
                        outlinePaint.color = C.series[band(part[1])].toArgb()
                        outlinePaint.strokeWidth = 5 * context.resources.displayMetrics.density
                    })
                }
                for ((a, b) in route.zipWithNext()) {
                    if (b.time - a.time > 30_000) { // no signal: no straight line across the map
                        draw()
                        part = mutableListOf(b)
                        continue
                    }
                    if (part.size > 1 && band(b) != band(part[1])) {
                        draw()
                        part = mutableListOf(a)
                    }
                    part += b
                }
                draw()
                val box = BoundingBox.fromGeoPoints(route.map { GeoPoint(it.lat!!, it.lon!!) })
                addOnFirstLayoutListener { _, _, _, _, _ -> zoomToBoundingBox(box.increaseByScale(1.2f), false, 40, 17.0, null) }
            }
        },
        modifier = Modifier.fillMaxWidth().height(320.dp).clip(RoundedCornerShape(12.dp)),
        onRelease = { it.onDetach() },
    )
    androidx.compose.foundation.layout.FlowRow(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        BANDS.forEachIndexed { i, (_, label) ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Box(Modifier.size(10.dp).clip(CircleShape).background(C.series[i]))
                Muted(label)
            }
        }
    }
}
