package com.seltos.obd

import com.seltos.obd.elm.bytesToHex
import com.seltos.obd.elm.checkCommand
import com.seltos.obd.elm.cleanReply
import com.seltos.obd.elm.parseFrames
import com.seltos.obd.elm.protocolKind
import com.seltos.obd.elm.selectEngineMessage
import com.seltos.obd.obd.decodeReplyHex
import com.seltos.obd.obd.parseDtcReplyHex
import com.seltos.obd.obd.vinFromMessages
import com.seltos.obd.trip.kmPerLitre
import com.seltos.obd.trip.lphFromMaf
import com.seltos.obd.trip.mafFromSpeedDensity
import kotlinx.serialization.Serializable
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Before
import org.junit.Test
import java.io.File

fun loadShared() = Shared.load { File("../../shared/$it").readText() }

@Serializable
data class Vectors(val pids: List<Pid>, val dtc: List<Dtc>, val raw: List<Raw>, val fuel: List<Fuel>, val tolerances: Tol) {
    @Serializable data class Pid(val reply: String, val pid: String, val expected: Double, val tolerance: Double)

    @Serializable data class Dtc(val reply: String, val can: Boolean, val expected: List<String>)

    @Serializable
    data class Raw(
        val name: String, val protocol: String, val headers: Boolean, val command: String, val raw: String, val expectedKind: String,
        val expectedEcu: String? = null, val expectedData: String? = null, val expectedVin: String? = null,
    )

    @Serializable
    data class Fuel(
        val name: String, val method: String, val fuel: String, val lambda: Double, val maf: Double = 0.0, val rpm: Double = 0.0,
        val map: Double = 0.0, val iat: Double = 0.0, val ve: Double = 0.0, val speed: Double, val expectedMaf: Double = 0.0,
        val expectedLph: Double, val expectedKmpl: Double?,
    )

    @Serializable data class Tol(val maf: Double, val lph: Double, val kmpl: Double)
}

/** Every case in shared/test-vectors.json, the same file the website must pass. */
class VectorsTest {
    private lateinit var v: Vectors

    @Before fun load() {
        loadShared()
        v = AppJson.decodeFromString(File("../../shared/test-vectors.json").readText())
    }

    @Test fun pids() = v.pids.forEach {
        val r = decodeReplyHex(it.reply)!!
        assertEquals(it.pid, r.pid)
        assertEquals(it.reply, it.expected, r.value, it.tolerance)
    }

    @Test fun faultCodes() = v.dtc.forEach { assertEquals(it.reply, it.expected, parseDtcReplyHex(it.reply, it.can)) }

    @Test fun rawReplies() = v.raw.forEach {
        val reply = cleanReply(it.raw, it.command)
        assertEquals(it.name, it.expectedKind, reply.kind.id)
        if (it.expectedKind == "ok") {
            // Also with the protocol unknown: the header length gives it away.
            for (p in listOf(it.protocol, null)) {
                val msgs = parseFrames(reply.lines, it.headers, protocolKind(p))
                val engine = selectEngineMessage(msgs)!!
                assertEquals(it.name, it.expectedEcu, engine.ecu)
                assertEquals(it.name, it.expectedData, bytesToHex(engine.data))
                if (it.expectedVin != null) assertEquals(it.expectedVin, vinFromMessages(msgs))
            }
        }
    }

    @Test fun fuel() = v.fuel.forEach {
        var maf = it.maf
        if (it.method != "maf") {
            maf = mafFromSpeedDensity(it.rpm, it.map, it.iat, it.ve, Shared.vehicle.displacementL)
            assertEquals(it.name, it.expectedMaf, maf, v.tolerances.maf)
        }
        val lph = lphFromMaf(maf, Shared.vehicle.fuels.getValue(it.fuel), it.lambda)
        assertEquals(it.name, it.expectedLph, lph, v.tolerances.lph)
        val kmpl = kmPerLitre(it.speed, lph)
        if (it.expectedKmpl == null) assertNull(kmpl) else assertEquals(it.name, it.expectedKmpl, kmpl!!, v.tolerances.kmpl)
    }

    @Test fun onlyReadCommandsAreAllowed() {
        listOf("01 0c", "0902", "ATSP6", "020200", "22F40C", "03").forEach { checkCommand(it) }
        listOf("04", "ATSH7E0", "2F1234", "3101", "ATPP", "0100;04", "1003", "ATSPA").forEach { c ->
            assertThrows(c, Exception::class.java) { checkCommand(c) }
        }
    }
}
