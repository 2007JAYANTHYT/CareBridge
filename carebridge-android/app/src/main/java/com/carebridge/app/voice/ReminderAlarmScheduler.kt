package com.carebridge.app.voice

import android.Manifest
import android.app.AlarmManager
import android.app.Notification
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.carebridge.app.CareBridgeApp
import com.carebridge.app.MainActivity
import com.carebridge.app.R
import com.carebridge.app.model.MedicationReminder

object ReminderAlarmScheduler {
    const val EXTRA_REMINDER_ID = "extra_reminder_id"
    const val EXTRA_MEDICINE_NAME = "extra_medicine_name"
    const val EXTRA_DOSE = "extra_dose"
    private val activeCallNotificationIds = java.util.Collections.synchronizedSet(mutableSetOf<Int>())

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

    fun cancelUpcomingAlarms(context: Context, reminders: List<MedicationReminder>) {
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
        reminders.forEach { rem ->
            val reqCode = ((rem.id and 0x7FFFFFFFL).toInt()).coerceAtLeast(100)
            val intent = Intent(context, ReminderAlarmReceiver::class.java)
            val pending = PendingIntent.getBroadcast(
                context,
                reqCode,
                intent,
                PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
            )
            if (pending != null) {
                alarmManager?.cancel(pending)
                pending.cancel()
            }
            cancelCallNotification(context, rem.id)
        }
    }
    fun showIncomingCallNotification(
        context: Context,
        reminderId: Long,
        medicineName: String,
        dose: String,
        silent: Boolean = false,
        insistent: Boolean = true
    ) {
        val hasNotifPerm = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        if (!hasNotifPerm) return

        val launchIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra(EXTRA_REMINDER_ID, reminderId)
        }
        val reqCode = ((reminderId and 0x7FFFFFFFL).toInt()).coerceAtLeast(101)
        val tapPending = PendingIntent.getActivity(
            context,
            reqCode,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val builder = NotificationCompat.Builder(context, CareBridgeApp.CHANNEL_MEDICATION)
            .setSmallIcon(android.R.drawable.stat_sys_phone_call)
            .setContentTitle("MediVox Voice Call: $medicineName")
            .setContentText(if (dose.isNotBlank()) "Time to take $medicineName ($dose). Tap to answer." else "Time for $medicineName. Tap to answer.")
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setOngoing(true)
            .setFullScreenIntent(tapPending, true)
            .setContentIntent(tapPending)

        if (silent) {
            builder.setSilent(true)
        } else {
            val ringSound = Uri.parse("android.resource://${context.packageName}/${R.raw.medivox_caller_tune}")
            builder
                .setSound(ringSound)
                .setVibrate(VoiceAssistantManager.CALL_VIBRATION_TIMINGS)
        }

        val notif = builder.build()
        if (!silent && insistent) {
            notif.flags = notif.flags or Notification.FLAG_INSISTENT
        }

        runCatching {
            activeCallNotificationIds.add(reqCode)
            NotificationManagerCompat.from(context).notify(reqCode, notif)
        }
    }

    fun cancelCallNotification(context: Context, reminderId: Long) {
        val reqCode = ((reminderId and 0x7FFFFFFFL).toInt()).coerceAtLeast(101)
        activeCallNotificationIds.remove(reqCode)
        runCatching {
            NotificationManagerCompat.from(context).cancel(reqCode)
        }
        VoiceAssistantManager.stopCallVibration(context)
    }

    fun cancelAllCallNotifications(context: Context) {
        val mgr = NotificationManagerCompat.from(context)
        val snapshot = synchronized(activeCallNotificationIds) {
            activeCallNotificationIds.toList().also { activeCallNotificationIds.clear() }
        }
        snapshot.forEach { id ->
            runCatching { mgr.cancel(id) }
        }
        VoiceAssistantManager.stopCallVibration(context)
    }

    fun showAlertNotification(
        context: Context,
        alertId: Long,
        title: String,
        message: String,
        urgent: Boolean = true
    ) {
        val hasNotifPerm = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        if (!hasNotifPerm) return

        val launchIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val reqCode = 50_000 + ((alertId and 0x7FFFL).toInt())
        val tapPending = PendingIntent.getActivity(
            context,
            reqCode,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        val builder = NotificationCompat.Builder(context, CareBridgeApp.CHANNEL_EMERGENCY)
            .setSmallIcon(android.R.drawable.ic_dialog_alert)
            .setContentTitle(title)
            .setContentText(message)
            .setStyle(NotificationCompat.BigTextStyle().bigText(message))
            .setCategory(if (urgent) NotificationCompat.CATEGORY_ALARM else NotificationCompat.CATEGORY_MESSAGE)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(tapPending)
            .setSound(soundUri)
            .setVibrate(VoiceAssistantManager.CALL_VIBRATION_TIMINGS)

        if (urgent) {
            VoiceAssistantManager.startCallVibration(context, repeat = false)
        }

        runCatching {
            NotificationManagerCompat.from(context).notify(reqCode, builder.build())
        }
    }
}

class ReminderAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val reminderId = intent.getLongExtra(ReminderAlarmScheduler.EXTRA_REMINDER_ID, -1L)
        val medName = intent.getStringExtra(ReminderAlarmScheduler.EXTRA_MEDICINE_NAME) ?: "Medication"
        val dose = intent.getStringExtra(ReminderAlarmScheduler.EXTRA_DOSE) ?: ""
        VoiceAssistantManager.startCallVibration(context, repeat = true)
        ReminderAlarmScheduler.showIncomingCallNotification(
            context = context,
            reminderId = reminderId,
            medicineName = medName,
            dose = dose,
            silent = false,
            insistent = true
        )
    }
}
