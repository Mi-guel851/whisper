/* Install the crash guard before Expo Router evaluates app routes. */
import "./lib/globalErrorHandler";
import "expo-router/entry";
