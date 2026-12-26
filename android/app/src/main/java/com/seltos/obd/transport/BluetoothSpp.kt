package com.seltos.obd.transport

import android.annotation.SuppressLint
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothSocket
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import java.io.IOException
import java.util.UUID
import kotlin.concurrent.thread
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** Standard Bluetooth serial port (SPP) service. */
private val SPP: UUID = UUID.fromString("00001101-0000-1000-8000-00805f9b34fb")

/** The real ELM327, already paired in Android's Bluetooth settings. The caller holds BLUETOOTH_CONNECT. */
@SuppressLint("MissingPermission")
class BluetoothSpp(private val device: BluetoothDevice, override val name: String, private val engine: CoroutineScope) : Transport {
    override val simulated = false
    override var onData: ((String) -> Unit)? = null
    override var onLost: ((String) -> Unit)? = null

    @Volatile private var socket: BluetoothSocket? = null
    override val isOpen get() = socket != null

    override suspend fun open() {
        if (isOpen) return
        val s = try {
            connect { device.createRfcommSocketToServiceRecord(SPP) }
        } catch (_: IOException) {
            // Some clones only accept the insecure version.
            connect { device.createInsecureRfcommSocketToServiceRecord(SPP) }
        }
        socket = s
        thread(name = "obd-read", isDaemon = true) { readLoop(s) }
    }

    /** connect() blocks for up to about 12 s; closing the socket is the only way to stop it. */
    private suspend fun connect(create: () -> BluetoothSocket): BluetoothSocket = suspendCancellableCoroutine { cont ->
        val s = try {
            create()
        } catch (e: IOException) {
            cont.resumeWithException(e)
            return@suspendCancellableCoroutine
        }
        cont.invokeOnCancellation { closeQuietly(s) }
        thread(name = "obd-connect", isDaemon = true) {
            try {
                s.connect()
                cont.resume(s) { _, _, _ -> closeQuietly(s) }
            } catch (e: Exception) { // also SecurityException, when the permission was taken away
                closeQuietly(s)
                if (cont.isActive) cont.resumeWithException(e)
            }
        }
    }

    private fun readLoop(s: BluetoothSocket) {
        val buf = ByteArray(1024)
        try {
            while (true) {
                val n = s.inputStream.read(buf)
                if (n < 0) throw IOException("End of stream")
                val text = String(buf, 0, n, Charsets.ISO_8859_1)
                engine.launch { if (socket === s) onData?.invoke(text) }
            }
        } catch (e: IOException) {
            engine.launch {
                // close() clears the socket first, so this is a real loss.
                if (socket === s) {
                    socket = null
                    closeQuietly(s)
                    onLost?.invoke(e.message ?: "Adapter disconnected")
                }
            }
        }
    }

    override suspend fun write(text: String) {
        val s = socket ?: throw IOException("Not connected")
        withContext(Dispatchers.IO) { s.outputStream.write(text.toByteArray(Charsets.ISO_8859_1)) }
    }

    override suspend fun close() {
        val s = socket
        socket = null
        if (s != null) closeQuietly(s)
    }

    private fun closeQuietly(s: BluetoothSocket) = try {
        s.close()
    } catch (_: IOException) {
    }
}
