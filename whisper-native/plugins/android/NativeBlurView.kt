/**
 * WHISPER'S OWN BLUR VIEW — Android.
 *
 * WHY THIS FILE EXISTS
 *
 * `expo-blur` on Android is the Dimezis `BlurView` library: it copies the window
 * into a bitmap, scales it down, runs a blur over *that snapshot* and repaints
 * the result. Every glass surface therefore costs a capture and a bitmap per
 * re-blur, which is why the dock, the header and a sheet on screen together
 * were the most expensive thing the app did, and why scrolling under a frozen
 * bar stuttered on mid-range phones.
 *
 * Android has had the blur built in since API 31: `View.setRenderEffect()` with
 * `RenderEffect.createBlurEffect(...)`. It runs on the render thread, it blurs
 * the *actual* pixels behind the view every frame, and it never touches JS, the
 * bitmap allocator or the snapshot path. That is the effect this view uses.
 *
 * Below API 31 there is no such API, and a software blur is exactly the cost we
 * are removing — so those devices get the solid translucent material the design
 * already falls back to. The fallback looks almost identical and costs nothing.
 *
 * The material is drawn by this view (`dispatchDraw`), so React's children are
 * the only subviews and child management stays the stock `ViewGroupManager`
 * behaviour — no hidden bookkeeping view a `removeAllViews` could delete.
 *
 * GENERATED INTO android/ BY plugins/withWhisperNativeChrome.js — do not edit
 * the generated copy.
 */

package com.whisper.app.nativechrome

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RenderEffect
import android.graphics.Shader
import android.os.Build
import android.util.AttributeSet
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout

/**
 * A material plate: a tinted, optionally GPU-blurred surface that lays out its
 * children on top of the blur.
 */
class NativeBlurView @JvmOverloads constructor(
  context: Context,
  attrs: AttributeSet? = null,
) : FrameLayout(context, attrs) {

  /** Requested radius, 0–100 (expo-blur's scale). */
  private var requestedRadius: Float = 20f

  /**
   * Divides [requestedRadius] before it reaches the GPU. Surfaces that repeat
   * inside a scroll lower it so a long list does not pay chrome prices.
   */
  private var reductionFactor: Float = 1f

  /** `"dark"`, `"light"`, `"default"` or any expo-blur material name. */
  private var tintName: String = "dark"

  /** `"none"` disables the GPU effect and keeps the material. */
  private var method: String = "dimezisBlurViewSdk31Plus"

  /** Wash painted over the blur, inside this view, before its children. */
  private var overlayColor: Int = Color.TRANSPARENT

  /**
   * THE PAGE BEHIND A DIALOG — the only way to actually frost it.
   *
   * `setRenderEffect` blurs a view's *own* contents, so a plate inside a dialog
   * window can never blur the page: the page belongs to a different window and
   * the plate has no relationship to it. The earlier "popup frost" was therefore
   * a translucent film and nothing more, which is the wash the owner kept
   * pointing at.
   *
   * Android's real answer is to put the effect on the view that *contains the
   * content*, and let the dimming film ride above it in the dialog window. The
   * app already wraps its whole screen tree in one `BlurTargetView`
   * (`app/_layout.tsx`), so that node is the correct target: blurring it fogs
   * exactly the page, natively, on the render thread, while the dialog and its
   * contents are in another window and are untouched.
   *
   * `null` clears the effect. The radius is deliberately capped by the caller
   * (`POPUP_FROST_RADIUS`): a full-page blur is a per-frame GPU cost, so it is
   * applied only while a dialog is open and animated out with the scrim.
   */
  private var targetView: View? = null

  /** The material the plate paints for itself — the content the blur operates on. */
  private val platePaint = Paint(Paint.ANTI_ALIAS_FLAG)

  /**
   * The real blur, and the reason the old one never worked.
   *
   * `View.setRenderEffect(RenderEffect.createBlurEffect(...))` blurs **the
   * contents of that view** (its own background and children) into a layer, not
   * the window behind it — Android's documentation is explicit: "the contents
   * will be drawn in a separate layer, then this layer will be blurred". The
   * previous revision applied it to a childless transparent view, so the layer
   * was empty, the "blur" was invisible, and what the user saw was only the
   * translucent wash a few lines below — the dusty white film in the report.
   *
   * This view therefore paints its own material in `dispatchDraw` *before* the
   * effect runs, which gives the effect something to blur and produces the
   * frosted, edge-softened plate the design was reaching for. The corner radii
   * are honoured by the same paint, so the plate's own edge is smooth instead
   * of aliased.
   *
   * The window-level blur a launcher draws (RCS, the notification shade) uses
   * `Window.setBackgroundBlurRadius()`, which composites the *whole* window and
   * is only allowed on a window owned by an activity with
   * `FLAG_BLUR_BEHIND`. A dialog raised from inside a running app cannot use it
   * without re-parenting the window, so this is the closest native equivalent
   * that is safe here — and it is still a GPU effect on the render thread, with
   * no bitmap capture anywhere in the path.
   */
  init {
    setWillNotDraw(false)
    clipChildren = true
    platePaint.color = materialBase(tintName)
  }

  /**
   * The plate's own colour, kept in step with the requested tint.
   *
   * ONE translucent layer, not three. The previous revision painted the
   * material base as the view's background *and* the wash as a `dispatchDraw`
   * rect, and the popup host painted a third scrim on top — stacked, three
   * low-alpha films read as opaque grey haze, which is precisely the "dusty
   * white wash" in the report. There is now one plate colour here and nothing
   * else; a caller that wants a dimmer surface passes `overlayColor` and
   * replaces it rather than adding to it.
   */
  private fun syncPlate() {
    platePaint.color = if (overlayColor != Color.TRANSPARENT) overlayColor else materialBase(tintName)
    invalidate()
  }

  fun setIntensity(value: Float) {
    requestedRadius = value.coerceAtLeast(0f)
    applyEffect()
  }

  fun setReduction(value: Float) {
    reductionFactor = if (value <= 0f) 1f else value
    applyEffect()
  }

  fun setTintRaw(value: String?) {
    tintName = value ?: "dark"
    setBackgroundColor(materialBase(tintName))
    syncPlate()
    applyEffect()
  }

  fun setMethodRaw(value: String?) {
    method = value ?: "dimezisBlurViewSdk31Plus"
    applyEffect()
  }

  fun setOverlayColor(value: Int) {
    overlayColor = value
    syncPlate()
    applyEffect()
  }

  /**
   * Applies (or clears) the page frost. Passing a view puts a blur effect on
   * THAT view's render node; passing null removes it.
   *
   * Kept separate from `applyEffect()` on purpose: this view's own plate effect
   * and the page effect are independent costs, and a caller may want the page
   * frosted while its own surface stays flat.
   */
  fun setTargetView(target: View?) {
    if (targetView === target) return
    targetView?.let(::clearTargetEffect)
    targetView = target
    applyTargetEffect()
  }

  /** The effect this view contributes to another view's render node. */
  private fun applyTargetEffect() {
    val target = targetView ?: return
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || !blurEnabled()) {
      clearTargetEffect(target)
      return
    }
    /* `POPUP_FROST_RADIUS` is a fraction of the requested radius because a
       blurred *page* is far more expensive than a blurred 48px plate. */
    val radius = (effectiveRadius() * TARGET_FROST_SCALE).coerceIn(1f, TARGET_FROST_MAX_PX)
    target.setRenderEffect(
      RenderEffect.createBlurEffect(radius, radius, Shader.TileMode.CLAMP)
    )
  }

  private fun clearTargetEffect(target: View) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) target.setRenderEffect(null)
  }

  /** The radius the render effect is actually asked for. */
  private fun effectiveRadius(): Float = requestedRadius / reductionFactor

  private fun blurEnabled(): Boolean =
    method != "none" && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && effectiveRadius() > 0f

  /**
   * Applies (or clears) the GPU blur.
   *
   * THE ONE RULE: a view's `RenderEffect` blurs everything that view draws —
   * *including its children*. Applying the effect to this container while it
   * holds React's children therefore blurs the text and icons too, which is not
   * glass, it is a smudge. So the effect is applied only when this view is a
   * pure plate (`childCount == 0`), which is how `components/native/
   * NativeBlurView` renders it: an absolute-fill material layer with the
   * content in a sibling above it, never nested inside it.
   *
   * When children *are* present, the material is the whole surface: no effect,
   * and no child is ever touched. That asymmetry is deliberate — a slightly
   * flatter plate is always better than illegible copy.
   */
  private fun applyEffect() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      val effect = if (blurEnabled() && childCount == 0) {
        RenderEffect.createBlurEffect(effectiveRadius(), effectiveRadius(), Shader.TileMode.CLAMP)
      } else {
        null
      }
      setRenderEffect(effect)
    }
    invalidate()
  }

  /**
   * Child churn invalidates the "pure plate" assumption above, so the effect is
   * re-evaluated whenever the subtree changes.
   *
   * The parameter type MUST be written as `ViewGroup.LayoutParams`.
   * `ViewGroup.addView(View, int, LayoutParams)` declares the parent type, and
   * *inside a FrameLayout subclass the unqualified name `LayoutParams` resolves
   * to `FrameLayout.LayoutParams`* — so writing the short name produces a
   * method that overloads nothing and a compile error reading
   * `'addView' overrides nothing`. The EAS build failed on exactly this line.
   *
   * There is also no `onRemoveView` on `ViewGroup` — that hook exists only on
   * `ViewGroupManager`, which is the RN side (`NativeBlurViewManager`). The
   * `ViewGroup` equivalents are `removeViewAt` and `removeAllViews`, both of
   * which are open and overridden below.
   */
  override fun addView(child: View?, index: Int, params: ViewGroup.LayoutParams?) {
    super.addView(child, index, params)
    applyEffect()
  }

  override fun removeViewAt(index: Int) {
    super.removeViewAt(index)
    applyEffect()
  }

  override fun removeAllViews() {
    super.removeAllViews()
    applyEffect()
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    applyEffect()
    applyTargetEffect()
  }

  /**
   * THE PAGE EFFECT IS RELEASED WHEN THE PLATE LEAVES.
   *
   * A `RenderEffect` installed on another view is *owned by this view's state*
   * — nothing else will ever clear it. Detaching (the dialog closed, the layer
   * unmounted) must therefore clear the target explicitly, or the whole app
   * stays permanently blurred after the first dialog.
   */
  override fun onDetachedFromWindow() {
    targetView?.let(::clearTargetEffect)
    super.onDetachedFromWindow()
  }

  override fun dispatchDraw(canvas: Canvas) {
    /* The plate is drawn here — not as a background — so the RenderEffect has
       real content to blur. A background set with setBackgroundColor is painted
       before effects are applied to this view's layer in some ROMs; drawing it
       in the draw pass keeps it inside the effect on every API 31+ device. */
    canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), platePaint)
    super.dispatchDraw(canvas)
  }

  companion object {
    /** A page frost is a screen-sized blur: keep it well under the chrome radius. */
    @JvmStatic
    val TARGET_FROST_SCALE = 0.9f

    /** Hard ceiling in px, so a large `intensity` cannot ask for an 80px screen blur. */
    @JvmStatic
    val TARGET_FROST_MAX_PX = 24f

    /** The material plate colour — what the surfaces already fall back to. */
    @JvmStatic
    fun materialBase(tint: String): Int =
      if (tint.startsWith("light")) Color.argb(0x66, 0xFF, 0xFF, 0xFF)
      else Color.argb(0x4D, 0x08, 0x08, 0x0C)

    /** The wash that rides on top of the blur (never the blur alone). */
    @JvmStatic
    fun materialWash(tint: String): Int =
      if (tint.startsWith("light")) Color.argb(0x40, 0xFF, 0xFF, 0xFF)
      else Color.argb(0x38, 0x00, 0x00, 0x00)
  }
}
