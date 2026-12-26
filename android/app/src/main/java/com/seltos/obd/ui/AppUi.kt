package com.seltos.obd.ui

import android.content.res.Configuration
import android.view.WindowManager
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.List
import androidx.compose.material.icons.outlined.Bluetooth
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.LocalGasStation
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.MoreHoriz
import androidx.compose.material.icons.outlined.Speed
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.seltos.obd.App
import com.seltos.obd.Connection
import com.seltos.obd.obd.SessionStatus

private enum class Tab(val route: String, val label: String, val icon: ImageVector) {
    HOME("home", "Home", Icons.Outlined.Home),
    LIVE("live", "Live", Icons.Outlined.Speed),
    TRIPS("trips", "Trips", Icons.AutoMirrored.Outlined.List),
    FUEL("fuel", "Fuel", Icons.Outlined.LocalGasStation),
    MORE("more", "More", Icons.Outlined.MoreHoriz),
}

private val TITLES = mapOf(
    "connect" to "Connect", "compatibility" to "Compatibility", "faults" to "Fault codes", "alerts" to "Alerts", "settings" to "Settings",
)

fun statusText(c: Connection) = when (c.status) {
    SessionStatus.LIVE -> if (c.simulated) "Simulator" else "Connected"
    SessionStatus.IGNITION_OFF -> "Ignition off"
    SessionStatus.RECOVERING -> "Reconnecting"
    else -> if (c.active) "Connecting" else "Not connected"
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AppUi(app: App) = SeltosTheme {
    val connection by app.engine.connection.collectAsStateWithLifecycle()
    val device by app.store.device.collectAsStateWithLifecycle()
    var route by rememberSaveable { mutableStateOf("home") }
    val parent = when {
        route.startsWith("trip/") -> "trips"
        route in TITLES -> "more"
        else -> null
    }
    BackHandler(route != "home") { route = parent ?: "home" }

    val window = LocalActivity.current?.window
    val keepOn = connection.live && device.keepScreenOn
    DisposableEffect(keepOn) {
        if (keepOn) window?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        onDispose { window?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }
    }

    // While the car moves, only the simple view (DASHBOARD_PLAN section 10). Above 5 km/h; stopped again at 2.
    var moving by remember { mutableStateOf(false) }
    var unlocked by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        app.engine.tracker.state.collect { s ->
            val speed = s.snapshot?.speed
            moving = if (moving) speed != null && speed > 2 else speed != null && speed > 5
        }
    }
    LaunchedEffect(connection.simulated) { if (!connection.simulated) unlocked = false }
    if (moving && !(unlocked && connection.simulated)) {
        DrivingView(app, connection.simulated) { unlocked = true }
        return@SeltosTheme
    }

    Scaffold(
        containerColor = C.page,
        topBar = {
            TopAppBar(
                title = { Text(TITLES[route] ?: Tab.entries.firstOrNull { it.route == route }?.label ?: "Trip", fontWeight = FontWeight.SemiBold) },
                navigationIcon = {
                    if (parent != null) IconButton({ route = parent }) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Back") }
                },
                actions = {
                    TextButton({ route = "connect" }) {
                        Icon(Icons.Outlined.Bluetooth, null, Modifier.size(18.dp), tint = if (connection.live) C.good else C.muted)
                        Text(statusText(connection), Modifier.padding(start = 6.dp), color = C.ink)
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = C.page),
            )
        },
        bottomBar = {
            NavigationBar(containerColor = C.surface) {
                for (t in Tab.entries) {
                    NavigationBarItem(
                        selected = route == t.route || parent == t.route,
                        onClick = { route = t.route },
                        icon = { Icon(t.icon, null) },
                        label = { Text(t.label) },
                        colors = NavigationBarItemDefaults.colors(indicatorColor = C.selected, selectedIconColor = C.ink, selectedTextColor = C.ink, unselectedIconColor = C.muted, unselectedTextColor = C.muted),
                    )
                }
            }
        },
    ) { inner ->
        Column(Modifier.padding(inner).fillMaxSize()) {
            when {
                route == "live" -> LiveScreen(app) { route = "connect" }
                route == "trips" -> TripsScreen(app) { route = "trip/$it" }
                route.startsWith("trip/") -> TripScreen(app, route.removePrefix("trip/").toLong()) { route = "trips" }
                route == "fuel" -> FuelScreen(app)
                route == "more" -> MoreScreen { route = it }
                route == "connect" -> ConnectScreen(app) { route = it }
                route == "compatibility" -> CompatibilityScreen(app)
                route == "faults" -> FaultsScreen(app)
                route == "alerts" -> AlertsScreen(app)
                route == "settings" -> SettingsScreen(app)
                else -> HomeScreen(app) { route = it }
            }
        }
    }
}

@Composable
private fun DrivingView(app: App, simulated: Boolean, onUnlock: () -> Unit) {
    val live by app.engine.tracker.state.collectAsStateWithLifecycle()
    val settings by app.store.settings.collectAsStateWithLifecycle()
    val s = live.snapshot
    Column(Modifier.fillMaxSize().background(C.page).safeDrawingPadding().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon(Icons.Outlined.Lock, null, Modifier.size(18.dp), tint = C.muted)
            Muted("Driving view. Menus unlock when the car stops.", Modifier.weight(1f))
            if (simulated) Secondary("Unlock (simulator only)", onClick = onUnlock)
        }
        for (a in live.alerts.take(2)) Notice(if (a.type.serious) Tone.BAD else Tone.WARN, a.type.text)
        val gear = "Gear ${s?.gear ?: "–"}"
        if (LocalConfiguration.current.orientation == Configuration.ORIENTATION_LANDSCAPE) {
            Row(Modifier.weight(1f), Arrangement.spacedBy(12.dp)) {
                BigValue("Speed", fmt(s?.speed), "km/h", Modifier.weight(1f))
                BigValue("RPM", fmt(s?.rpm), gear, Modifier.weight(1f))
            }
        } else {
            BigValue("Speed", fmt(s?.speed), "km/h", Modifier.weight(1f))
            BigValue("RPM", fmt(s?.rpm), gear, Modifier.weight(1f))
        }
        Card {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Stat("Coolant", "${fmt(s?.coolant)} °C", Modifier.weight(1f), 36.sp)
                coolantTone(s?.coolant, settings.limits)?.let { Badge(it, toneWord(it)) }
            }
        }
    }
}

@Composable
private fun BigValue(label: String, value: String, unit: String, modifier: Modifier) = Card(modifier = modifier) {
    Column(Modifier.fillMaxSize(), Arrangement.Center, Alignment.CenterHorizontally) {
        Text(label, color = C.muted, fontSize = 18.sp)
        Text(value, fontSize = 88.sp, lineHeight = 88.sp, fontWeight = FontWeight.Bold, maxLines = 1)
        Text(unit, color = C.muted, fontSize = 20.sp)
    }
}
