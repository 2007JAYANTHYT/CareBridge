package com.carebridge.app.voice

import android.Manifest
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import com.carebridge.app.CareBridgeApp
import com.carebridge.app.MainActivity
import com.carebridge.app.data.LocalDatabaseHelper

/**
 * WorkManager background worker that persists across restarts and alerts the user
 * when due medication reminders need attention.
 */
class ReminderWorker(
    private val appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val db = LocalDatabaseHelper(appContext)
        val now = System.currentTimeMillis()
        val reminders = db.getReminders("demo-patient-1")
        val due = reminders.filter {
            it.status == "pending" && it.scheduledTimeMillis <= now && it.windowEndMillis >= now
        }

        if (due.isNotEmpty() && hasNotificationPermission()) {
            val first = due.first()
            val intent = Intent(appContext, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            val pendingIntent = PendingIntent.getActivity(
                appContext,
                first.id.toInt(),
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val notification = NotificationCompat.Builder(appContext, CareBridgeApp.CHANNEL_MEDICATION)
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle("MediVox Medication Reminder")
                .setContentText("Time for ${first.medicineName} (${first.dose}). Tap to open in-app AI call.")
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setContentIntent(pendingIntent)
                .build()

            NotificationManagerCompat.from(appContext).notify(first.id.toInt(), notification)
        }

        return Result.success()
    }

    private fun hasNotificationPermission(): Boolean {
        return if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(
                appContext,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }
}
