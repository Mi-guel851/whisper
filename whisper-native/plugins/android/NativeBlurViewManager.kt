/**
 * ViewManager for NativeBlurView (see NativeBlurView.kt).
 *
 * Deliberately a plain `ViewGroupManager` with no Fabric spec, so the same
 * source builds under both the legacy and new architectures.
 *
 * GENERATED INTO android/ BY plugins/withWhisperNativeChrome.js.
 */
package com.whisper.app.nativechrome

import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.ViewGroupManager
import com.facebook.react.uimanager.annotations.ReactProp

/**
 * Child management is the stock `ViewGroupManager` behaviour: the material is
 * painted by the view itself, so every subview is a React child.
 */
class NativeBlurViewManager : ViewGroupManager<NativeBlurView>() {

  override fun getName(): String = "NativeBlurView"

  override fun createViewInstance(context: ThemedReactContext): NativeBlurView =
    NativeBlurView(context)

  /** `intensity` on the JS side; the radius in px after the reduction is applied. */
  @ReactProp(name = "intensity", defaultFloat = 20f)
  fun setIntensity(view: NativeBlurView, intensity: Float) {
    view.setIntensity(intensity)
  }

  @ReactProp(name = "tint")
  fun setTint(view: NativeBlurView, tint: String?) {
    view.setTintRaw(tint)
  }

  @ReactProp(name = "blurMethod")
  fun setMethod(view: NativeBlurView, method: String?) {
    view.setMethodRaw(method)
  }

  /** List-tier downsampling: the native view divides the radius by this. */
  @ReactProp(name = "blurReductionFactor", defaultFloat = 1f)
  fun setReduction(view: NativeBlurView, factor: Float) {
    view.setReduction(factor)
  }

  @ReactProp(name = "overlayColor")
  fun setOverlay(view: NativeBlurView, color: Int) {
    view.setOverlayColor(color)
  }

  /**
   * `blurTargetTag` — the React tag of the view this plate should FROST.
   *
   * The only honest way to blur the page behind a dialog: the effect has to be
   * installed on the page's own render node, because a view can only blur its
   * own contents. `0` clears it.
   *
   * Resolution walks up from this view to the root that owns the tag reaper,
   * rather than trusting a `findViewById` from the plate's own window — a plate
   * inside a dialog cannot see the page's window at all, which is the whole
   * point. `ReactFindViewUtil` does that traversal for both architectures.
   */
  @ReactProp(name = "blurTargetTag", defaultInt = 0)
  fun setBlurTarget(view: NativeBlurView, tag: Int) {
    if (tag == 0) {
      view.setTargetView(null)
      return
    }
    val context = view.context
    val reactContext = context as? com.facebook.react.bridge.ReactContext
    val uiManager = reactContext?.getNativeModule(com.facebook.react.uimanager.UIManagerModule::class.java)
    @Suppress("DEPRECATION")
    val resolved = uiManager?.resolveView(tag)
    view.setTargetView(resolved?.takeIf { it !== view })
  }
}
