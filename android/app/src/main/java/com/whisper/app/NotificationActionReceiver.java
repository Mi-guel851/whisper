package com.whisper.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.RemoteInput;

/** Handles direct-message actions that must work without first opening JavaScript. */
public final class NotificationActionReceiver extends BroadcastReceiver {
    public static final String ACTION_REPLY = "com.whisper.app.NOTIFICATION_REPLY";
    public static final String ACTION_MUTE = "com.whisper.app.NOTIFICATION_MUTE";
    public static final String REPLY_KEY = "whisper_reply_text";
    private static final long MUTE_DURATION_MS = 24L * 60L * 60L * 1000L;

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        String conversationId = intent.getStringExtra("conversationId");
        if (conversationId == null || conversationId.isEmpty()) return;

        if (ACTION_MUTE.equals(intent.getAction())) {
            context.getSharedPreferences("whisper_notification_mutes", Context.MODE_PRIVATE)
                    .edit()
                    .putLong(conversationId, System.currentTimeMillis() + MUTE_DURATION_MS)
                    .apply();
            int notificationId = intent.getIntExtra("notificationId", 0);
            if (notificationId != 0) NotificationManagerCompat.from(context).cancel(notificationId);
            return;
        }

        if (!ACTION_REPLY.equals(intent.getAction())) return;
        Bundle results = RemoteInput.getResultsFromIntent(intent);
        CharSequence reply = results == null ? null : results.getCharSequence(REPLY_KEY);
        String encodedReply = reply == null ? "" : Uri.encode(reply.toString().trim());
        if (encodedReply.length() > 3000) encodedReply = encodedReply.substring(0, 3000);
        String url = "whisperapp://chat/" + Uri.encode(conversationId)
                + (encodedReply.isEmpty() ? "?reply=true" : "?quickReply=" + encodedReply);
        Intent open = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        open.setClass(context, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        try {
            context.startActivity(open);
        } catch (RuntimeException ignored) {
            // The main task may be unavailable during shutdown; the existing
            // notification remains and its standard tap path can still reopen it.
        }
    }
}
