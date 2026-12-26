package com.seltos.obd.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Error
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private val SHAPE = RoundedCornerShape(16.dp)

/** A scrolling page of cards. */
@Composable
fun Page(content: @Composable ColumnScope.() -> Unit) = Column(
    Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 12.dp),
    verticalArrangement = Arrangement.spacedBy(12.dp),
    content = content,
)

@Composable
fun Card(title: String? = null, modifier: Modifier = Modifier, onClick: (() -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) = Column(
    modifier.fillMaxWidth().clip(SHAPE).background(C.surface).border(1.dp, C.line, SHAPE)
        .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier).padding(16.dp),
    verticalArrangement = Arrangement.spacedBy(8.dp),
) {
    if (title != null) Text(title, Modifier.semantics { heading() }, fontWeight = FontWeight.SemiBold, fontSize = 17.sp)
    content()
}

@Composable
fun Headline(label: String, value: String, unit: String, note: String?, brush: Brush, modifier: Modifier) = Column(
    modifier.clip(SHAPE).background(brush).padding(16.dp),
) {
    Text(label, fontSize = 14.sp)
    Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(value, Modifier.alignByBaseline(), fontSize = 28.sp, fontWeight = FontWeight.Bold, maxLines = 1)
        Text(unit, Modifier.alignByBaseline(), fontSize = 14.sp, maxLines = 1)
    }
    if (note != null) Text(note, fontSize = 13.sp)
}

@Composable
fun Stat(label: String, value: String, modifier: Modifier = Modifier, size: TextUnit = 20.sp) = Column(modifier) {
    Text(label, color = C.muted, fontSize = 13.sp)
    Text(value, fontSize = size, fontWeight = FontWeight.SemiBold)
}

/** Two values per line. */
@Composable
fun StatGrid(vararg stats: Pair<String, String>) = Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
    for (pair in stats.toList().chunked(2)) {
        Row(Modifier.fillMaxWidth()) {
            for ((l, v) in pair) Stat(l, v, Modifier.weight(1f))
        }
    }
}

@Composable
fun Muted(text: String, modifier: Modifier = Modifier) = Text(text, modifier, color = C.muted, fontSize = 14.sp, lineHeight = 20.sp)

@Composable
fun Line(label: String, value: String) = Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
    Text(label, Modifier.weight(1f), color = C.muted, fontSize = 14.sp)
    Text(value, fontSize = 14.sp)
}

enum class Tone(val color: Color, val icon: ImageVector) {
    GOOD(C.good, Icons.Outlined.CheckCircle),
    WARN(C.warn, Icons.Outlined.WarningAmber),
    BAD(C.bad, Icons.Outlined.Error),
}

/** Never colour alone: icon and word too. */
@Composable
fun Badge(tone: Tone, word: String) = Row(
    Modifier.clip(RoundedCornerShape(50)).background(tone.color.copy(alpha = 0.18f)).padding(horizontal = 10.dp, vertical = 4.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(6.dp),
) {
    Icon(tone.icon, null, Modifier.size(16.dp), tint = tone.color)
    Text(word, fontSize = 13.sp)
}

@Composable
fun Notice(tone: Tone, text: String) = Row(
    Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(tone.color.copy(alpha = 0.14f)).padding(12.dp),
    horizontalArrangement = Arrangement.spacedBy(10.dp),
) {
    Icon(tone.icon, null, Modifier.size(20.dp), tint = tone.color)
    Text(text, fontSize = 14.sp, lineHeight = 20.sp)
}

@Composable
fun Primary(text: String, modifier: Modifier = Modifier, enabled: Boolean = true, danger: Boolean = false, onClick: () -> Unit) =
    Button(onClick, modifier.heightIn(min = 48.dp), enabled, colors = ButtonDefaults.buttonColors(containerColor = if (danger) C.bad else C.accent, contentColor = C.ink)) { Text(text) }

@Composable
fun Secondary(text: String, modifier: Modifier = Modifier, enabled: Boolean = true, onClick: () -> Unit) =
    OutlinedButton(onClick, modifier.heightIn(min = 48.dp), enabled, colors = ButtonDefaults.outlinedButtonColors(contentColor = C.ink)) { Text(text) }

@Composable
fun <T> Chips(options: List<Pair<T, String>>, selected: T, onSelect: (T) -> Unit) = androidx.compose.foundation.layout.FlowRow(
    horizontalArrangement = Arrangement.spacedBy(8.dp),
) {
    for ((v, label) in options) FilterChip(v == selected, { onSelect(v) }, { Text(label) })
}

@Composable
fun CheckRow(text: String, checked: Boolean, onChange: (Boolean) -> Unit) = Row(
    Modifier.fillMaxWidth().toggleable(checked, role = Role.Checkbox, onValueChange = onChange).heightIn(min = 48.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(12.dp),
) {
    Checkbox(checked, null)
    Text(text, fontSize = 15.sp)
}

@Composable
fun SwitchRow(title: String, note: String?, checked: Boolean, onChange: (Boolean) -> Unit) = Row(
    Modifier.fillMaxWidth().toggleable(checked, role = Role.Switch, onValueChange = onChange).heightIn(min = 48.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(12.dp),
) {
    Column(Modifier.weight(1f)) {
        Text(title, fontSize = 15.sp)
        if (note != null) Muted(note)
    }
    Switch(checked, null)
}

@Composable
fun NumberInput(label: String, value: String, modifier: Modifier = Modifier, bad: Boolean = false, onChange: (String) -> Unit) = OutlinedTextField(
    value, onChange, modifier.fillMaxWidth(), label = { Text(label) }, singleLine = true, isError = bad,
    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
)

@Composable
fun MenuRow(icon: ImageVector, title: String, note: String, onClick: () -> Unit) = Row(
    Modifier.fillMaxWidth().clip(SHAPE).background(C.surface).border(1.dp, C.line, SHAPE).clickable(onClick = onClick).padding(16.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(14.dp),
) {
    Icon(icon, null, tint = C.muted)
    Column(Modifier.weight(1f)) {
        Text(title, fontWeight = FontWeight.SemiBold)
        Muted(note)
    }
    Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, null, tint = C.muted)
}

@Composable
fun Confirm(title: String, text: String, yes: String, danger: Boolean = true, onNo: () -> Unit, onYes: () -> Unit) = AlertDialog(
    onDismissRequest = onNo,
    title = { Text(title) },
    text = { Text(text) },
    confirmButton = { TextButton(onYes) { Text(yes, color = if (danger) Color(0xFFFF8A8A) else C.ink) } },
    dismissButton = { TextButton(onNo) { Text("Cancel", color = C.ink) } },
)
