/* Install the crash guard before Expo Router evaluates app routes. */
import "./lib/globalErrorHandler";
import "./lib/backgroundNotificationReply";
import "expo-router/entry";
