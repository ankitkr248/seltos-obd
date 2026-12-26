package com.seltos.obd.ui

import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color

/** The website's colours (web/src/theme). Dark only. */
object C {
    val page = Color(0xFF0F1424)
    val surface = Color(0xFF161D31)
    val selected = Color(0xFF3A2A5C)
    val line = Color(0xFF2A334D)
    val ink = Color(0xFFF2F4FA)
    val muted = Color(0xFFA3ACC4)
    val good = Color(0xFF0AAC23)
    val warn = Color(0xFFFBB315)
    val bad = Color(0xFFDC3C3D)
    val accent = Color(0xFF6B45D6)
    val series = listOf(Color(0xFF00A9B5), Color(0xFF7A5AF0), Color(0xFFCF8A1C), Color(0xFFE0409A))
    val headline1 = Brush.linearGradient(listOf(Color(0xFFA8359F), Color(0xFF6B45D6)))
    val headline2 = Brush.linearGradient(listOf(Color(0xFF00757F), Color(0xFF2A5FC4)))
}

@Composable
fun SeltosTheme(content: @Composable () -> Unit) = MaterialTheme(
    colorScheme = darkColorScheme(
        primary = C.accent, onPrimary = C.ink, primaryContainer = C.selected, onPrimaryContainer = C.ink,
        secondary = C.series[0], onSecondary = C.ink, secondaryContainer = C.selected, onSecondaryContainer = C.ink,
        background = C.page, onBackground = C.ink, surface = C.page, onSurface = C.ink,
        surfaceVariant = C.surface, onSurfaceVariant = C.muted, outline = C.muted, outlineVariant = C.line,
        surfaceContainer = C.surface, surfaceContainerHigh = C.surface, surfaceContainerHighest = C.surface, surfaceContainerLow = C.surface,
        error = C.bad, onError = C.ink,
    ),
    // Outside a Scaffold (the driving view) text would be black.
    content = { CompositionLocalProvider(LocalContentColor provides C.ink, content = content) },
)
