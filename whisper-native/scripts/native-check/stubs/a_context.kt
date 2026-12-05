// Stand-ins for the Android framework surface used by NativeBlurView.kt.
// Signatures mirror the real SDK: that is the whole point — an override that
// does not exist in the real SDK does not exist here either, so `override`
// fails to compile in this sandbox exactly as it did on EAS.
package android.content

open class Context
