package com.carebridge.app

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.media.AudioAttributes
import android.media.RingtoneManager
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
            runCatching { mgr.deleteNotificationChannel("carebridge_medications") }
            val ringUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
                ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
                ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
            val alarmAttrs = AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ALARM)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build()
            val medChannel = NotificationChannel(
                CHANNEL_MEDICATION,
                "Medication Voice Calls",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Loud ringing and vibrating MediVox medication call alerts"
                enableVibration(true)
                vibrationPattern = longArrayOf(0L, 1000L, 200L, 1000L, 200L, 1000L, 300L)
                setSound(ringUri, alarmAttrs)
                setBypassDnd(true)
            }
            val sosChannel = NotificationChannel(
                CHANNEL_EMERGENCY,
                "Emergency SOS Alerts",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Urgent emergency SOS & unanswered call alerts"
                enableVibration(true)
                vibrationPattern = longArrayOf(0L, 1000L, 200L, 1000L, 200L, 1000L, 300L)
                setBypassDnd(true)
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
        const val CHANNEL_MEDICATION = "carebridge_medications_v2"
        const val CHANNEL_EMERGENCY = "carebridge_emergency"
    }
}
