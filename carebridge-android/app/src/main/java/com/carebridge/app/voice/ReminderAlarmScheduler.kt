package com.carebridge.app.voice

import android.Manifest
import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.RingtoneManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.carebridge.app.CareBridgeApp
import com.carebridge.app.MainActivity
import com.carebridge.app.model.MedicationReminder

object ReminderAlarmScheduler {
    const val EXTRA_REMINDER_ID = "extra_reminder_id"
    const val EXTRA_MEDICINE_NAME = "extra_medicine_name"
    const val EXTRA_DOSE = "extra_dose"

    fun scheduleUpcomingAlarms(context: Context, reminders: List<MedicationReminder>) {
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
        val now = System.currentTimeMillis()
        val maxFutureMs = now + 48 * 60 * 60 * 1000L

        reminders
            .filter {
                (it.status == "pending" || it.status == "snoozed") &&
                    it.scheduledTimeMillis > now - 30_000L &&
                    it.scheduledTimeMillis <= maxFutureMs
            }
            .take(20)
            .forEach { rem ->
                val triggerAt = maxOf(rem.scheduledTimeMillis, now + 1000L)
                val intent = Intent(context, ReminderAlarmReceiver::class.java).apply {
                    putExtra(EXTRA_REMINDER_ID, rem.id)
                    putExtra(EXTRA_MEDICINE_NAME, rem.medicineName)
                    putExtra(EXTRA_DOSE, rem.dose)
                }
                val reqCode = ((rem.id and 0x7FFFFFFFL).toInt()).coerceAtLeast(100)
                val pending = PendingIntent.getBroadcast(
                    context,
                    reqCode,
                    intent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                runCatching {
                    val showIntent = Intent(context, MainActivity::class.java).apply {
                        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
                        putExtra(EXTRA_REMINDER_ID, rem.id)
                    }
                    val showPending = PendingIntent.getActivity(
                        context,
                        reqCode + 100_000,
                        showIntent,
                        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                    )
                    val canExact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarmManager.canScheduleExactAlarms()
                    if (canExact) {
                        if (triggerAt - now <= 15 * 60_000L) {
                            alarmManager.setAlarmClock(AlarmManager.AlarmClockInfo(triggerAt, showPending), pending)
                        } else {
                            alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pending)
                        }
                    } else {
                        alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pending)
                    }
                }.onFailure {
                    runCatching {
                        alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pending)
                    }
                }
            }
    }
}

class ReminderAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val reminderId = intent.getLongExtra(ReminderAlarmScheduler.EXTRA_REMINDER_ID, -1L)
        val medName = intent.getStringExtra(ReminderAlarmScheduler.EXTRA_MEDICINE_NAME) ?: "Medication"
        val dose = intent.getStringExtra(ReminderAlarmScheduler.EXTRA_DOSE) ?: ""

        val hasNotifPerm = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        if (!hasNotifPerm) return

        val launchIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra(ReminderAlarmScheduler.EXTRA_REMINDER_ID, reminderId)
        }
        val reqCode = ((reminderId and 0x7FFFFFFFL).toInt()).coerceAtLeast(101)
        val tapPending = PendingIntent.getActivity(
            context,
            reqCode,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val ringSound = runCatching { RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE) }
            .getOrNull() ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)

        val notif = NotificationCompat.Builder(context, CareBridgeApp.CHANNEL_MEDICATION)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle("MediVox Voice Call: $medName")
            .setContentText(if (dose.isNotBlank()) "Time to take $medName ($dose). Tap to answer." else "Time for $medName. Tap to answer.")
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setSound(ringSound)
            .setAutoCancel(true)
            .setFullScreenIntent(tapPending, true)
            .setContentIntent(tapPending)
            .build()

        runCatching {
            NotificationManagerCompat.from(context).notify(reqCode, notif)
        }
    }
}
