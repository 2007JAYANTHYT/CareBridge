package com.carebridge.app

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import com.carebridge.app.voice.ReminderWorker
import java.util.concurrent.TimeUnit

class CareBridgeApp : Application() {

    override fun onCreate() {
        super.onCreate()
        createNotificationChannels()
        scheduleBackgroundReminders()
    }

    private fun createNotificationChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val mgr = getSystemService(NotificationManager::class.java) ?: return
            val medChannel = NotificationChannel(
                CHANNEL_MEDICATION,
                "Medication Reminders",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Scheduled MediVox medication reminder alerts"
                enableVibration(true)
                vibrationPattern = longArrayOf(0L, 900L, 250L, 900L, 250L, 900L, 450L)
            }
            val sosChannel = NotificationChannel(
                CHANNEL_EMERGENCY,
                "Emergency SOS Alerts",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Urgent emergency SOS & unanswered call alerts"
                enableVibration(true)
                vibrationPattern = longArrayOf(0L, 900L, 250L, 900L, 250L, 900L, 450L)
            }
            mgr.createNotificationChannel(medChannel)
            mgr.createNotificationChannel(sosChannel)
        }
    }

    private fun scheduleBackgroundReminders() {
        val work = PeriodicWorkRequestBuilder<ReminderWorker>(15, TimeUnit.MINUTES).build()
        WorkManager.getInstance(this).enqueueUniquePeriodicWork(
            "carebridge_medication_check",
            ExistingPeriodicWorkPolicy.KEEP,
            work
        )
    }

    companion object {
        const val CHANNEL_MEDICATION = "carebridge_medications"
        const val CHANNEL_EMERGENCY = "carebridge_emergency"
    }
}
