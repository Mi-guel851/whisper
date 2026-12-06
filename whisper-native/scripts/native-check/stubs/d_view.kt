package android.view

import android.content.Context
import android.graphics.Canvas
import android.graphics.RenderEffect
import android.util.AttributeSet

open class View(val context: Context) {
  var visibility: Int = 0
  fun setRenderEffect(effect: RenderEffect?) {}
  fun setBackgroundColor(color: Int) {}
  fun setWillNotDraw(b: Boolean) {}
  fun invalidate() {}
  open fun onAttachedToWindow() {}
  /* Real signature from android.view.View: `protected void onDetachedFromWindow()`. */
  open fun onDetachedFromWindow() {}
  open fun dispatchDraw(canvas: Canvas) {}
  val width: Int get() = 0
  val height: Int get() = 0
}

open class ViewGroup(context: Context, attrs: AttributeSet?) : View(context) {
  open class LayoutParams
  open fun addView(child: View?, index: Int, params: LayoutParams?) {}
  open fun addView(child: View?) {}
  open fun removeViewAt(index: Int) {}
  open fun removeAllViews() {}
  open val childCount: Int get() = 0
  open fun getChildAt(index: Int): View? = null
  var clipChildren: Boolean = true
}
