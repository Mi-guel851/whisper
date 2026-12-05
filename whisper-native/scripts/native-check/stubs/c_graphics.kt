package android.graphics

open class Canvas {
  fun drawRect(l: Float, t: Float, r: Float, b: Float, paint: Paint) {}
}

class Color {
  companion object {
    const val TRANSPARENT = 0
    @JvmStatic
    fun argb(a: Int, r: Int, g: Int, b: Int): Int = 0
  }
}

open class Paint(flags: Int) {
  companion object {
    const val ANTI_ALIAS_FLAG = 1
  }
  var color: Int = 0
}

class Shader private constructor() {
  enum class TileMode { CLAMP }
}

class RenderEffect private constructor() {
  companion object {
    @JvmStatic
    fun createBlurEffect(
      radiusX: Float,
      radiusY: Float,
      edgeTreatment: Shader.TileMode,
    ): RenderEffect = RenderEffect()
  }
}
