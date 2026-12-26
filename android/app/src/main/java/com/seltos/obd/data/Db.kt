package com.seltos.obd.data

import androidx.room.Dao
import androidx.room.Database
import androidx.room.Insert
import androidx.room.Query
import androidx.room.RoomDatabase
import androidx.room.Transaction
import androidx.room.TypeConverter
import androidx.room.TypeConverters
import androidx.room.Upsert
import com.seltos.obd.AppJson
import com.seltos.obd.obd.FreezeFrame
import com.seltos.obd.obd.MonitorInfo
import kotlinx.coroutines.flow.Flow

class Converters {
    @TypeConverter fun gears(v: Map<String, Double>) = AppJson.encodeToString(v)
    @TypeConverter fun toGears(v: String): Map<String, Double> = AppJson.decodeFromString(v)
    @TypeConverter fun codes(v: List<String>) = AppJson.encodeToString(v)
    @TypeConverter fun toCodes(v: String): List<String> = AppJson.decodeFromString(v)
    @TypeConverter fun monitors(v: List<MonitorInfo>) = AppJson.encodeToString(v)
    @TypeConverter fun toMonitors(v: String): List<MonitorInfo> = AppJson.decodeFromString(v)
    @TypeConverter fun freeze(v: FreezeFrame?) = v?.let { AppJson.encodeToString(it) }
    @TypeConverter fun toFreeze(v: String?): FreezeFrame? = v?.let { AppJson.decodeFromString(it) }
}

@Dao
interface ObdDao {
    @Query("SELECT * FROM trip ORDER BY start DESC") fun trips(): Flow<List<Trip>>
    @Query("SELECT * FROM trip ORDER BY start DESC") suspend fun allTrips(): List<Trip>
    @Query("SELECT * FROM trip WHERE `end` IS NULL") suspend fun openTrips(): List<Trip>
    @Query("SELECT * FROM trip WHERE id = :id") fun trip(id: Long): Flow<Trip?>
    @Upsert suspend fun saveTrip(t: Trip)
    @Insert suspend fun addSamples(s: List<Sample>)
    @Query("SELECT * FROM sample WHERE tripId = :id ORDER BY time") suspend fun samples(id: Long): List<Sample>
    @Query("SELECT MAX(time) FROM sample WHERE tripId = :id") suspend fun lastSampleTime(id: Long): Long?
    @Query("DELETE FROM trip WHERE id = :id") suspend fun deleteTripRow(id: Long)
    @Query("DELETE FROM sample WHERE tripId = :id") suspend fun deleteSamples(id: Long)
    @Query("DELETE FROM alert WHERE tripId = :id") suspend fun deleteAlerts(id: Long)

    /** Totals and samples together, so a crash never leaves one without the other. */
    @Transaction
    suspend fun saveProgress(t: Trip, s: List<Sample>) {
        saveTrip(t)
        if (s.isNotEmpty()) addSamples(s)
    }

    @Transaction
    suspend fun deleteTrip(id: Long) {
        deleteTripRow(id)
        deleteSamples(id)
        deleteAlerts(id)
    }

    @Insert suspend fun addRefuel(r: Refuel)
    @Query("SELECT * FROM refuel ORDER BY date DESC") fun refuels(): Flow<List<Refuel>>
    @Query("SELECT * FROM refuel ORDER BY date DESC") suspend fun allRefuels(): List<Refuel>
    @Query("DELETE FROM refuel WHERE id = :id") suspend fun deleteRefuel(id: Long)

    @Insert suspend fun addFault(f: FaultSnapshot)
    @Query("SELECT * FROM fault ORDER BY time DESC") fun faults(): Flow<List<FaultSnapshot>>
    @Query("SELECT * FROM fault ORDER BY time DESC") suspend fun allFaults(): List<FaultSnapshot>

    @Insert suspend fun addAlert(a: AlertRecord)
    @Query("SELECT * FROM alert ORDER BY time DESC LIMIT 300") fun alerts(): Flow<List<AlertRecord>>
    @Query("SELECT * FROM alert ORDER BY time DESC") suspend fun allAlerts(): List<AlertRecord>
}

@Database(entities = [Trip::class, Sample::class, Refuel::class, FaultSnapshot::class, AlertRecord::class], version = 1)
@TypeConverters(Converters::class)
abstract class ObdDb : RoomDatabase() {
    abstract fun dao(): ObdDao
}
