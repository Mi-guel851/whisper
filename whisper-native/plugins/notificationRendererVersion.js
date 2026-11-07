/* Single source of truth for the Android notification renderer revision.
 * The prebuild plugins, push-health UI, APK verifier and test fixtures all
 * read this value so a native bump cannot leave a stale marker behind.
 * Keep the app module independent of Kotlin classes owned by
 * expo-notifications. */
module.exports = "whisper-android-notifications-11";
