package com.seltos.obd.elm

import com.seltos.obd.transport.Transport
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull

class ElmTimeoutException(command: String) : Exception("No reply to $command")

class DisconnectedException(message: String = "Adapter disconnected") : Exception(message)

enum class LogDir { TX, RX, INFO }

/**
 * One command at a time: send, wait for the '>' prompt, then send the next (PLAN.md section 4).
 * All calls run on the engine's single thread, so plain fields are safe.
 */
class ElmClient(
    val transport: Transport,
    val timeoutMs: Long = 2000,
    private val log: (LogDir, String) -> Unit = { _, _ -> },
) {
    var headers = false
    var protocol = ProtocolKind.UNKNOWN
    var consecutiveTimeouts = 0
        private set

    private val buffer = StringBuilder()
    private var pending: CompletableDeferred<String>? = null
    private val mutex = Mutex()
    private var disposed = false

    init {
        transport.onData = ::handleData
    }

    fun linkLost(reason: String) {
        log(LogDir.INFO, "link closed: $reason")
        pending?.completeExceptionally(DisconnectedException(reason))
    }

    fun dispose() {
        disposed = true
        transport.onData = null
        pending?.completeExceptionally(DisconnectedException("Client closed"))
    }

    /** Sends an allowed command. STOPPED and CAN ERROR are retried once, as the plan asks. */
    suspend fun send(command: String, timeoutMs: Long = this.timeoutMs, retry: Boolean = true): CleanReply {
        val cmd = checkCommand(command)
        val reply = exchange(cmd, timeoutMs)
        if (retry && (reply.kind == ReplyKind.STOPPED || reply.kind == ReplyKind.CAN_ERROR)) {
            log(LogDir.INFO, "${reply.kind.id} on $cmd, retrying once")
            return exchange(cmd, timeoutMs)
        }
        return reply
    }

    /** Service 04. Only after the user confirms, and only with the engine off. */
    suspend fun clearCodes(userConfirmed: Boolean, engineRpm: Double?): CleanReply {
        if (!userConfirmed) throw CommandNotAllowedException("Clearing codes needs user confirmation")
        if (engineRpm != null && engineRpm > 0) {
            throw CommandNotAllowedException("Turn the engine off (ignition on) before clearing codes")
        }
        return exchange("04", 5000)
    }

    private suspend fun exchange(command: String, timeoutMs: Long): CleanReply = mutex.withLock {
        if (disposed || !transport.isOpen) throw DisconnectedException()
        // Anything left over belongs to an earlier, timed-out command.
        buffer.clear()
        val reply = CompletableDeferred<String>()
        pending = reply
        log(LogDir.TX, command)
        try {
            val raw = withTimeoutOrNull(timeoutMs) {
                try {
                    transport.write(command + "\r")
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    throw DisconnectedException(e.message ?: "Write failed")
                }
                reply.await()
            }
            if (raw == null) {
                consecutiveTimeouts++
                log(LogDir.INFO, "timeout on $command ($consecutiveTimeouts in a row)")
                throw ElmTimeoutException(command)
            }
            consecutiveTimeouts = 0
            cleanReply(raw, command)
        } finally {
            pending = null
        }
    }

    private fun handleData(chunk: String) {
        buffer.append(chunk)
        while (true) {
            val i = buffer.indexOf(">")
            if (i < 0) return
            val text = buffer.substring(0, i)
            buffer.delete(0, i + 1)
            log(LogDir.RX, text.replace("\r", "\\r").replace("\n", "\\n"))
            pending?.complete(text) // A reply with nothing pending is stale and dropped.
        }
    }
}
