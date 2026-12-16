/** Patch the installed RN Screens source, not generated android/. EAS runs this
 * from postinstall. Fail on upstream changes instead of silently losing blur —
 * or, for the gradient icon pass, instead of silently losing the ramp. */
const fs = require('node:fs');
const path = require('node:path');
const MARKER = '// WHISPER_NATIVE_TAB_BLUR';
const GRADIENT_MARKER = 'WHISPER_TAB_GRADIENT_ICON';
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
  patchGradientTabIcons(root);
}

/**
 * THE FOCUSED TAB ICON'S WHISPER RAMP.
 *
 * BottomNavigationView tints every icon through `itemIconTintList`, and a
 * tint flattens any artwork to a single colour — the baked ramp in
 * `*-on-gradient.png` would die under it. The applicator therefore stops
 * installing the container tint and instead:
 *
 *   · tints the IDLE drawable directly with the same normal colour, so the
 *     theme still drives unselected icons and a theme change re-tints every
 *     registered target on the next appearance pass;
 *   · leaves the SELECTED drawable carrying its own baked ramp.
 *
 * `updateTabAppearance` runs the shared pass before the menu items, so a
 * freshly registered target always finds its tint already set. Guarded by
 * its own marker: a second run is a no-op, an upstream rewrite fails loudly.
 */
function patchGradientTabIcons(screensRoot) {
  const kt = path.join(screensRoot, 'android/src/main/java/com/swmansion/rnscreens/gamma/tabs/appearance/TabsAppearanceApplicator.kt');
  let source = fs.readFileSync(kt, 'utf8');
  if (source.includes(GRADIENT_MARKER)) return;
  source = replaceOnce(
    source,
    '    fun updateSharedAppearance(',
    `    /* ${GRADIENT_MARKER}: the focused icon's artwork carries the Whisper
       ramp, so it must never pass through the container tint. The idle
       drawable keeps the same theme colour, tinted directly per drawable. */
    private var whisperIdleTint: ColorStateList? = null
    private val whisperIdleTintTargets = mutableListOf<android.graphics.drawable.Drawable>()

    fun updateSharedAppearance(`,
    'gradient icon fields',
  );
  source = replaceOnce(
    source,
    '        val iconColors = intArrayOf(iconDisabledColor, iconSelectedColor, iconFocusedColor, iconNormalColor)\n        bottomNavigationView.itemIconTintList = ColorStateList(states, iconColors)',
    `        val iconColors = intArrayOf(iconDisabledColor, iconSelectedColor, iconFocusedColor, iconNormalColor)
        /* ${GRADIENT_MARKER}: a container tint would flatten the ramp on the
           focused drawable to one colour, so the tint list is not installed.
           The idle drawable is tinted directly with the same normal colour —
           and every registered target is re-tinted here so a theme change
           still lands. */
        whisperIdleTint = ColorStateList.valueOf(iconNormalColor)
        for (target in whisperIdleTintTargets) {
            target.setTintList(whisperIdleTint)
        }
        bottomNavigationView.itemIconTintList = null`,
    'gradient icon tint list',
  );
  source = replaceOnce(
    source,
    '        if (menuItem.icon != targetIcon) {\n            menuItem.icon = targetIcon\n        }\n    }',
    `        if (menuItem.icon != targetIcon) {
            menuItem.icon = targetIcon
        }

        /* ${GRADIENT_MARKER}: tint the idle drawable directly, register it for
           future appearance passes, and leave the selected drawable carrying
           its own baked ramp. */
        tabsScreen.icon?.mutate()?.let { idle ->
            if (!whisperIdleTintTargets.contains(idle)) {
                whisperIdleTintTargets.add(idle)
            }
            whisperIdleTint?.let { tint -> idle.setTintList(tint) }
        }
        tabsScreen.selectedIcon?.mutate()?.setTintList(null)
    }`,
    'gradient icon menu item',
  );
  fs.writeFileSync(kt, source);
}

module.exports = { patchNativeTabs };
