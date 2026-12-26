package com.seltos.obd

import com.seltos.obd.elm.LogDir
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Every adapter command and reply, status change and error, saved on the phone. The newest 4 to 8 MB are kept. */
class LogBook(private val dir: File, scope: CoroutineScope) {
    private val current = File(dir, "log.txt")
    private val previous = File(dir, "log-old.txt")
    private val buffer = StringBuilder()
    private val time = SimpleDateFormat("yyyy-MM-dd HH:mm:ss.SSS", Locale.US)

    init {
        scope.launch(Dispatchers.IO) {
            while (true) {
                delay(2000)
                flush()
            }
        }
    }

    @Synchronized
    fun add(dir: LogDir, text: String) {
        val mark = when (dir) {
            LogDir.TX -> "→"
            LogDir.RX -> "←"
            LogDir.INFO -> "·"
        }
        // The VIN never leaves the phone: its reply is not written down.
        val safe = if (dir == LogDir.RX && vinPending) "(VIN hidden)" else text
        vinPending = dir == LogDir.TX && text == "0902"
        buffer.append(time.format(Date())).append(' ').append(mark).append(' ').append(safe).append('\n')
    }

    private var vinPending = false

    fun info(text: String) = add(LogDir.INFO, text)

    @Synchronized
    fun flush() {
        if (buffer.isEmpty()) return
        val text = buffer.toString()
        buffer.clear()
        runCatching {
            if (current.length() > 4_000_000) {
                previous.delete()
                current.renameTo(previous)
            }
            current.appendText(text)
        }
    }

    /** One file with everything, for the share sheet. */
    fun export(target: File) {
        flush()
        target.outputStream().use { out -> listOf(previous, current).filter { it.exists() }.forEach { f -> f.inputStream().use { it.copyTo(out) } } }
    }

    @Synchronized
    fun clear() {
        buffer.clear()
        current.delete()
        previous.delete()
    }
}
