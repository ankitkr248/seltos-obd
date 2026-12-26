package com.seltos.obd.data

import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey
import com.seltos.obd.obd.FreezeFrame
import com.seltos.obd.obd.MonitorInfo
import com.seltos.obd.trip.MileageMethod
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

// Stored records. The JSON names are the website's, so one backup file works in both.

@Serializable
@Entity(tableName = "trip")
data class Trip(
    @PrimaryKey val id: Long,
    val start: Long,
    /** Null while recording. */
    val end: Long? = null,
    @SerialName("distance_km") val distanceKm: Double = 0.0,
    @SerialName("gps_distance_km") val gpsDistanceKm: Double? = null,
    @SerialName("fuel_l") val fuelL: Double = 0.0,
    /** Before tank calibration. */
    @SerialName("fuel_raw_l") val fuelRawL: Double = 0.0,
    @SerialName("idle_s") val idleS: Double = 0.0,
    @SerialName("max_speed") val maxSpeed: Double = 0.0,
    @SerialName("harsh_brakes") val harshBrakes: Int = 0,
    @SerialName("harsh_accels") val harshAccels: Int = 0,
    /** Some readings were missing. */
    val incomplete: Boolean = false,
    @SerialName("gear_s") val gearS: Map<String, Double> = emptyMap(),
    val method: MileageMethod = MileageMethod.NONE,
    val estimated: Boolean = true,
    val simulated: Boolean = false,
    /** Moving, not coasting, with the 2-minute average speed below the city limit. */
    @SerialName("city_s") val cityS: Double = 0.0,
    @SerialName("highway_s") val highwayS: Double = 0.0,
    @SerialName("coast_s") val coastS: Double = 0.0,
    @SerialName("rest_v") val restV: Double? = null,
    @SerialName("crank_v") val crankV: Double? = null,
    @SerialName("charge_v") val chargeV: Double? = null,
    @SerialName("coolant_start") val coolantStart: Double? = null,
    @SerialName("coolant_max") val coolantMax: Double? = null,
    @SerialName("warmup_s") val warmupS: Double? = null,
) {
    val durationS get() = if (end == null) 0.0 else maxOf(0.0, (end - start) / 1000.0)
}

@Serializable
@Entity(tableName = "sample", indices = [Index("tripId")])
data class Sample(
    @kotlinx.serialization.Transient @PrimaryKey(autoGenerate = true) val id: Long = 0,
    @SerialName("trip_id") val tripId: Long,
    val time: Long,
    val speed: Double? = null,
    val rpm: Double? = null,
    val map: Double? = null,
    val maf: Double? = null,
    val coolant: Double? = null,
    val voltage: Double? = null,
    val throttle: Double? = null,
    val load: Double? = null,
    @SerialName("fuel_lph") val fuelLph: Double? = null,
    val gear: Int? = null,
    val lat: Double? = null,
    val lon: Double? = null,
)

@Serializable
@Entity(tableName = "refuel")
data class Refuel(
    @kotlinx.serialization.Transient @PrimaryKey(autoGenerate = true) val id: Long = 0,
    /** ISO time. */
    val date: String,
    val litres: Double,
    val price: Double? = null,
    @SerialName("full_tank") val fullTank: Boolean = false,
    @SerialName("app_litres") val appLitres: Double? = null,
    @SerialName("distance_km") val distanceKm: Double? = null,
    @SerialName("factor_before") val factorBefore: Double = 1.0,
    @SerialName("factor_after") val factorAfter: Double = 1.0,
)

@Serializable
@Entity(tableName = "fault")
data class FaultSnapshot(
    @kotlinx.serialization.Transient @PrimaryKey(autoGenerate = true) val id: Long = 0,
    /** ISO time. */
    val time: String,
    val stored: List<String> = emptyList(),
    val pending: List<String> = emptyList(),
    val permanent: List<String> = emptyList(),
    val freezeFrame: FreezeFrame? = null,
    val mil: Boolean? = null,
    val monitors: List<MonitorInfo> = emptyList(),
    val distanceSinceClearKm: Double? = null,
)

@Serializable
@Entity(tableName = "alert", indices = [Index("tripId")])
data class AlertRecord(
    @kotlinx.serialization.Transient @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val time: Long,
    /** AlertType.id */
    val type: String,
    val value: Double,
    @SerialName("trip_id") val tripId: Long? = null,
)
