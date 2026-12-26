package com.seltos.obd.obd

import com.seltos.obd.GearConfig
import com.seltos.obd.ShiftConfig
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.ln
import kotlin.math.roundToInt

// Gear estimate for the 6-speed manual (PLAN.md section 8). RPM / speed is nearly constant in each gear.

/** Returns 1..6, or null for clutch down / neutral / unknown. */
fun estimateGear(rpm: Double?, speed: Double?, ratios: List<Double>, cfg: GearConfig): Int? {
    if (rpm == null || speed == null || speed < cfg.minSpeedKmh || rpm < 600) return null
    val ratio = rpm / speed
    val best = ratios.indices.minByOrNull { abs(ratio / ratios[it] - 1) } ?: return null
    return if (abs(ratio / ratios[best] - 1) <= cfg.matchTolerance) best + 1 else null
}

/**
 * Learns the ratios by grouping observed rpm/speed values (1-D k-means in log space, seeded with the current
 * ratios). A gear with too few observations keeps its old value.
 */
fun learnRatios(observations: List<Double>, current: List<Double>, minPerGear: Int = 20): List<Double> {
    val obs = observations.filter { it.isFinite() && it > 5 && it < 250 }.map { ln(it) }
    if (obs.size < minPerGear) return current
    var centres = current.map { ln(it) }
    var counts = IntArray(centres.size)
    for (iter in 0 until 25) {
        val sums = DoubleArray(centres.size)
        counts = IntArray(centres.size)
        for (v in obs) {
            val k = centres.indices.minByOrNull { abs(v - centres[it]) }!!
            sums[k] += v
            counts[k]++
        }
        val next = centres.mapIndexed { i, c -> if (counts[i] > 0) sums[i] / counts[i] else c }
        val moved = next.indices.any { abs(next[it] - centres[it]) > 1e-6 }
        centres = next
        if (!moved) break
    }
    val learned = centres.mapIndexed { i, c -> if (counts[i] >= minPerGear) exp(c) else current[i] }
    // Ratios must keep falling from 1st to 6th; otherwise keep the old set.
    if (learned.zipWithNext().any { (a, b) -> b >= a }) return current
    return learned.map { (it * 10).roundToInt() / 10.0 }
}

enum class Shift { UP, DOWN }

fun shiftHint(gear: Int?, rpm: Double?, load: Double?, gears: Int, cfg: ShiftConfig): Shift? = when {
    gear == null || rpm == null || load == null -> null
    gear < gears && rpm > cfg.upAboveRpm && load < cfg.upBelowLoadPct -> Shift.UP
    gear > 1 && rpm < cfg.downBelowRpm && load > cfg.downAboveLoadPct -> Shift.DOWN
    else -> null
}
