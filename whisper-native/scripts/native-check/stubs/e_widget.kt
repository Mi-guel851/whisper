package android.widget

import android.content.Context
import android.util.AttributeSet
import android.view.ViewGroup

open class FrameLayout(context: Context, attrs: AttributeSet? = null) : ViewGroup(context, attrs) {
  class LayoutParams : ViewGroup.LayoutParams()
}
