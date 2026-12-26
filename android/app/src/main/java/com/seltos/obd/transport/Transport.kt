package com.seltos.obd.transport

/** Everything above this layer works the same with the simulator or the real adapter. */
interface Transport {
    val name: String
    val simulated: Boolean
    val isOpen: Boolean

    /** Set by ElmClient and ObdSession. Called on the engine's single thread. */
    var onData: ((String) -> Unit)?

    /** The link dropped without close() being called. */
    var onLost: ((String) -> Unit)?

    /** Opens (or re-opens) the link. */
    suspend fun open()
    suspend fun close()
    suspend fun write(text: String)
}
