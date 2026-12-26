package com.seltos.obd.trip

import com.seltos.obd.CoastConfig
import com.seltos.obd.FuelProps
import com.seltos.obd.VeConfig
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

// Fuel use and mileage for the 1.5 petrol (PLAN.md section 7).

@Serializable
enum class MileageMethod(val label: String) {
    @SerialName("fuelRate") FUEL_RATE("Fuel rate from the car (PID 5E)"),
    @SerialName("maf") MAF("Airflow sensor (PID 10)"),
    @SerialName("speedDensity") SPEED_DENSITY("Speed-density (RPM, manifold pressure, intake temperature)"),
    @SerialName("none") NONE("Not available"),
}

/** Best method the car supports: 5E, then MAF, then speed-density. */
fun chooseMethod(s: Set<String>): MileageMethod = when {
    "5E" in s -> MileageMethod.FUEL_RATE
    "10" in s -> MileageMethod.MAF
    "0C" in s && "0B" in s && "0F" in s -> MileageMethod.SPEED_DENSITY
    else -> MileageMethod.NONE
}

/** L/h = MAF x 3600 / (AFR x lambda x density). Fuel trims are deliberately not applied. */
fun lphFromMaf(maf: Double, fuel: FuelProps, lambda: Double = 1.0) = maf * 3600 / (fuel.afr * lambda * fuel.densityGPerL)

/** MAF = (RPM / 120) x MAP x displacement x VE x 28.97 / (8.314 x (IAT + 273.15)). */
fun mafFromSpeedDensity(rpm: Double, mapKpa: Double, iatC: Double, ve: Double, displacementL: Double) =
    rpm / 120 * mapKpa * displacementL * ve * 28.97 / (8.314 * (iatC + 273.15))

/** km/l, or null while stationary (show L/h instead). Infinity while coasting with fuel cut. */
fun kmPerLitre(speed: Double?, lph: Double?): Double? = when {
    speed == null || lph == null || speed < 3 -> null
    lph <= 0 -> Double.POSITIVE_INFINITY
    else -> speed / lph
}

data class FuelInputs(
    val rpm: Double? = null,
    val speed: Double? = null,
    val map: Double? = null,
    val maf: Double? = null,
    val throttle: Double? = null,
    val fuelRate: Double? = null,
    val lambda: Double? = null,
    val iat: Double? = null,
    /** PID 03 system 1 status, when the car reports it. */
    val fuelStatus: Int? = null,
)

/**
 * Engine braking in gear: the engine normally cuts fuel. Throttle at its closed value, RPM above 1300, speed above
 * 20 km/h, very low manifold pressure. PID 03 confirms it when available.
 */
fun isCoasting(s: FuelInputs, closedThrottle: Double?, cfg: CoastConfig): Boolean {
    if (s.rpm == null || s.speed == null || s.rpm <= cfg.minRpm || s.speed <= cfg.minSpeedKmh) return false
    if (s.throttle != null && closedThrottle != null && s.throttle > closedThrottle + cfg.throttleMarginPct) return false
    if (s.map != null && s.map >= cfg.maxMapKpa) return false
    if (s.map == null && s.throttle == null) return false
    return s.fuelStatus == null || s.fuelStatus == 4
}

data class FuelContext(
    val method: MileageMethod,
    val fuel: FuelProps,
    val displacementL: Double,
    val ve: VeConfig,
    val coast: CoastConfig,
    val closedThrottle: Double?,
    /** Tank calibration factor; 1 until calibrated. */
    val factor: Double,
)

data class FuelResult(val rawLph: Double?, val lph: Double?, val kmpl: Double?, val coasting: Boolean)

fun instantFuel(s: FuelInputs, ctx: FuelContext): FuelResult {
    // Fall back down the list if the chosen reading is missing right now.
    val order = when (ctx.method) {
        MileageMethod.FUEL_RATE -> listOf(MileageMethod.FUEL_RATE, MileageMethod.MAF, MileageMethod.SPEED_DENSITY)
        MileageMethod.MAF -> listOf(MileageMethod.MAF, MileageMethod.SPEED_DENSITY)
        else -> listOf(ctx.method)
    }
    val coasting = isCoasting(s, ctx.closedThrottle, ctx.coast)
    val raw = order.firstNotNullOfOrNull { rawLph(it, s, ctx) }?.let { if (coasting) 0.0 else it }
    val lph = raw?.times(ctx.factor)
    return FuelResult(raw, lph, kmPerLitre(s.speed, lph), coasting)
}

private fun rawLph(method: MileageMethod, s: FuelInputs, ctx: FuelContext): Double? {
    val lambda = s.lambda?.takeIf { it > 0 } ?: 1.0
    return when (method) {
        MileageMethod.FUEL_RATE -> s.fuelRate
        MileageMethod.MAF -> s.maf?.let { lphFromMaf(it, ctx.fuel, lambda) }
        MileageMethod.SPEED_DENSITY -> {
            if (s.rpm == null || s.map == null || s.iat == null) return null
            if (s.rpm <= 0) return 0.0
            val idle = s.rpm < ctx.ve.idleMaxRpm && (s.speed ?: 0.0) <= ctx.ve.idleMaxSpeedKmh
            lphFromMaf(mafFromSpeedDensity(s.rpm, s.map, s.iat, if (idle) ctx.ve.idle else ctx.ve.driving, ctx.displacementL), ctx.fuel, lambda)
        }
        MileageMethod.NONE -> null
    }
}

/** new factor = old factor x (litres filled / litres the app calculated). */
fun newCalibrationFactor(old: Double, filled: Double, appLitres: Double) =
    if (appLitres <= 0 || filled <= 0) old else old * (filled / appLitres)

/** Trip average: total distance / total litres. Null until 100 m driven. */
fun averageKmpl(distanceKm: Double, litres: Double): Double? = if (litres > 0 && distanceKm >= 0.1) distanceKm / litres else null
