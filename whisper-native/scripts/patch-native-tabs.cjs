/** Patch the installed RN Screens source, not generated android/. EAS runs this
 * from postinstall. Fail on upstream changes instead of silently losing blur.
 *
 * Tab icons are NOT patched any more: the gradient-icon pass disabled
 * Material's container tint and tinted idle drawables through a side channel,
 * which could leave the initially-selected Home icon untinted pure white.
 * Stock container tinting (brand colour selected, palette idle colour
 * otherwise) is correct from the first frame; see lib/nativeTabIcons.ts. */
const fs = require('node:fs');
const path = require('node:path');
const MARKER = '// WHISPER_NATIVE_TAB_BLUR';
function replaceOnce(text, before, after, name) {
  if (!text.includes(before) || text.indexOf(before) !== text.lastIndexOf(before)) {
    throw new Error(`Unable to patch react-native-screens: ${name} changed`);
  }
  return text.replace(before, after);
}
function patchNativeTabs(root) {
  const kt = path.join(root, 'android/src/main/java/com/swmansion/rnscreens/gamma/tabs/container/TabsContainer.kt');
  const gradle = path.join(root, 'android/build.gradle');
  let source = fs.readFileSync(kt, 'utf8');
  let build = fs.readFileSync(gradle, 'utf8');
  if (!source.includes(MARKER)) {
    source = replaceOnce(source, 'import android.content.res.Configuration\n', 'import android.content.res.Configuration\nimport android.os.Build\nimport eightbitlab.com.blurview.BlurView\n', 'imports');
    source = replaceOnce(source, '    private val appearanceCoordinator =\n', `    ${MARKER}
    // The capture source is the scene, not this blur view or the navigation
    // controls. It is a sibling behind the native BottomNavigationView.
    private val whisperTabBlur: BlurView? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            BlurView(context).apply {
                layoutParams = LayoutParams(LayoutParams.MATCH_PARENT, 0, Gravity.BOTTOM)
                isClickable = false
                isFocusable = false
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                setupWith(contentView).setBlurRadius(14f)
            }
        } else null

    private val appearanceCoordinator =
`, 'blur view');
    source = replaceOnce(source, '            updateInterfaceInsets()\n            invalidationFlags.isNavigationMenuAppearanceInvalidated = true', `            whisperTabBlur?.let {
                it.visibility = if (newValue) View.GONE else View.VISIBLE
                it.setBlurAutoUpdate(!newValue)
            }
            updateInterfaceInsets()
            invalidationFlags.isNavigationMenuAppearanceInvalidated = true`, 'visibility');
    source = replaceOnce(source, '        addView(contentView)\n        addView(bottomNavigationView)', `        addView(contentView)
        whisperTabBlur?.let { addView(it) }
        addView(bottomNavigationView)
        bottomNavigationView.addOnLayoutChangeListener { _, _, top, _, bottom, _, _, _, _ ->
            whisperTabBlur?.let { blur ->
                val height = bottom - top
                if (blur.layoutParams.height != height) {
                    blur.layoutParams = LayoutParams(LayoutParams.MATCH_PARENT, height, Gravity.BOTTOM)
                }
            }
        }`, 'layer order');
  }
  if (!build.includes("com.github.Dimezis:BlurView:version-2.0.4")) {
    build = replaceOnce(build, 'repositories {\n    maven {\n        url "${reactNativeRootDir}/android"', 'repositories {\n    maven { url "https://jitpack.io" } // WHISPER_NATIVE_TAB_BLUR\n    maven {\n        url "${reactNativeRootDir}/android"', 'repositories');
    // Some versions have more than one dependencies block. Patch the last,
    // which is the actual Android library dependency block.
    const marker = "    implementation 'com.facebook.react:react-native:+'";
    build = replaceOnce(build, marker, marker + "\n    implementation 'com.github.Dimezis:BlurView:version-2.0.4' // WHISPER_NATIVE_TAB_BLUR", 'dependency');
  }
  fs.writeFileSync(kt, source);
  fs.writeFileSync(gradle, build);
}

module.exports = { patchNativeTabs };
