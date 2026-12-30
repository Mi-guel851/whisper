/* react-native-gesture-handler's only installation requirement on Android is
   that its module is evaluated before anything registers a touch handler — RNGH
   v2 dropped the old `RNGestureHandlerEnabledRootView` MainActivity override
   (and RN 0.86's ReactHost entry has no such hook), so this import *is* the
   setup. It must stay above every other import, including the crash guard:
   the guard installs global ErrorUtils handlers, and an error raised while
   RNGH's native module registers would then be attributed to the wrong layer. */
import "react-native-gesture-handler";
/* Install the crash guard before Expo Router evaluates app routes. */
import "./lib/globalErrorHandler";
import "./lib/backgroundNotificationReply";
/* Headless write-action dispatcher: defineTask must run at bundle
   evaluation so a killed-process action tap can reach it. */
import "./lib/headlessNotificationActions";
import "expo-router/entry";
