package com.seltos.obd.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.log10
import kotlin.math.pow

private val LABEL = TextStyle(color = C.muted, fontSize = 12.sp)

/** A round step that gives 2 to 4 grid lines. */
private fun niceStep(max: Double): Double {
    val raw = max / 3
    val p = 10.0.pow(kotlin.math.floor(log10(raw)))
    return listOf(1.0, 2.0, 2.5, 5.0, 10.0).first { it * p >= raw } * p
}

/** Draws the grid and returns the plot area. The scale starts at 0. */
private fun DrawScope.grid(tm: TextMeasurer, top: Double, step: Double, left: String, right: String): Rect {
    val decimals = if (step % 1.0 != 0.0) 1 else 0
    val labels = (0..(top / step).toInt()).map { it * step to tm.measure(fmt(it * step, decimals), LABEL) }
    val w = labels.maxOf { it.second.size.width } + 8.dp.toPx()
    val h = labels[0].second.size.height
    val r = Rect(w, h / 2f, size.width, size.height - h - 6.dp.toPx())
    for ((v, l) in labels) {
        val y = r.bottom - (v / top).toFloat() * r.height
        drawLine(C.line, Offset(r.left, y), Offset(r.right, y), 1.dp.toPx())
        drawText(l, topLeft = Offset(w - 8.dp.toPx() - l.size.width, y - h / 2f))
    }
    if (left.isNotEmpty()) drawText(tm.measure(left, LABEL), topLeft = Offset(r.left, size.height - h))
    if (right.isNotEmpty()) tm.measure(right, LABEL).let { drawText(it, topLeft = Offset(r.right - it.size.width, size.height - h)) }
    return r
}

/** One reading over time. Touch or drag to read a point. A missing value breaks the line. */
@Composable
fun LineChart(points: List<Pair<Long, Double?>>, name: String, unit: String, color: Color, heightDp: Int = 170, timeText: (Long) -> String = ::clock) {
    val known = points.mapNotNull { it.second }
    if (points.size < 2 || known.isEmpty()) return Muted("No $name readings yet.")
    val tm = rememberTextMeasurer()
    var touch by remember { mutableStateOf<Float?>(null) }
    val from = points.first().first
    val span = (points.last().first - from).coerceAtLeast(1)
    val current by rememberUpdatedState(points)
    // The touched time is a share of the width, so it stays put while live points arrive.
    val picked = touch?.let { f -> current.filter { it.second != null }.minByOrNull { abs(it.first - (from + f * span)) } }
    val max = known.max()
    Column {
        Text(
            if (picked != null) "${fmt(picked.second)} $unit at ${timeText(picked.first)}" else "Highest ${fmt(max)} $unit",
            color = C.muted, fontSize = 13.sp,
        )
        var plotLeft = 0f
        Canvas(
            Modifier.fillMaxWidth().height(heightDp.dp)
                .semantics { contentDescription = "$name chart, from ${fmt(known.min())} to ${fmt(max)} $unit" }
                .pointerInput(Unit) { detectTapGestures { touch = ((it.x - plotLeft) / (size.width - plotLeft)).coerceIn(0f, 1f) } }
                .pointerInput(Unit) { detectHorizontalDragGestures { c, _ -> touch = ((c.position.x - plotLeft) / (size.width - plotLeft)).coerceIn(0f, 1f) } },
        ) {
            val step = niceStep(maxOf(max, 1.0))
            val top = ceil(maxOf(max, 1.0) / step) * step
            val r = grid(tm, top, step, timeText(from), timeText(points.last().first))
            plotLeft = r.left
            fun at(p: Pair<Long, Double?>) = Offset(r.left + (p.first - from).toFloat() / span * r.width, r.bottom - (p.second!! / top).toFloat() * r.height)
            val path = Path()
            var open = false
            for (p in points) {
                if (p.second == null) {
                    open = false
                } else {
                    val o = at(p)
                    if (open) path.lineTo(o.x, o.y) else path.moveTo(o.x, o.y)
                    open = true
                }
            }
            drawPath(path, color, style = Stroke(2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
            if (picked != null) {
                val o = at(picked)
                drawLine(C.muted, Offset(o.x, r.top), Offset(o.x, r.bottom), 1.dp.toPx())
                drawCircle(C.surface, 7.dp.toPx(), o)
                drawCircle(color, 5.dp.toPx(), o)
            }
        }
    }
}

/** One column per label. Tap a column to read it; the last one is shown at first. */
@Composable
fun BarChart(bars: List<Pair<String, Double?>>, name: String, unit: String, color: Color) {
    val known = bars.mapNotNull { it.second }
    if (known.isEmpty()) return Muted("Nothing to show yet.")
    val tm = rememberTextMeasurer()
    var touched by remember(bars.size) { mutableStateOf(bars.indexOfLast { it.second != null }) }
    val i = touched.coerceIn(bars.indices)
    Column {
        Text("${bars[i].first}: ${bars[i].second?.let { "${fmt(it, 1)} $unit" } ?: "no drives"}", color = C.muted, fontSize = 13.sp)
        var plotLeft = 0f
        Canvas(
            Modifier.fillMaxWidth().height(170.dp)
                .semantics { contentDescription = "$name: " + bars.filter { it.second != null }.joinToString { "${it.first} ${fmt(it.second, 1)} $unit" } }
                .pointerInput(bars.size) { detectTapGestures { touched = ((it.x - plotLeft) / (size.width - plotLeft) * bars.size).toInt().coerceIn(bars.indices) } },
        ) {
            val step = niceStep(maxOf(known.max(), 1.0))
            val top = ceil(maxOf(known.max(), 1.0) / step) * step
            val r = grid(tm, top, step, "", "")
            plotLeft = r.left
            val slot = r.width / bars.size
            val w = minOf(slot * 0.6f, 36.dp.toPx())
            bars.forEachIndexed { n, (label, v) ->
                val x = r.left + slot * (n + 0.5f)
                if (v != null) {
                    val y = r.bottom - (v / top).toFloat() * r.height
                    val c = CornerRadius(4.dp.toPx())
                    val shape = Path().apply { addRoundRect(RoundRect(Rect(Offset(x - w / 2, y), Size(w, r.bottom - y)), topLeft = c, topRight = c)) }
                    drawPath(shape, if (n == i) color else color.copy(alpha = 0.55f))
                }
                val l = tm.measure(label, LABEL)
                drawText(l, topLeft = Offset(x - l.size.width / 2f, size.height - l.size.height))
            }
        }
    }
}
