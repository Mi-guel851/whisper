const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { patchNativeTabs } = require('../scripts/patch-native-tabs.cjs');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whisper-native-tabs-'));
  const file = path.join(root, 'android/src/main/java/com/swmansion/rnscreens/gamma/tabs/container/TabsContainer.kt');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `import android.content.res.Configuration
    private val appearanceCoordinator =
            updateInterfaceInsets()
            invalidationFlags.isNavigationMenuAppearanceInvalidated = true
        addView(contentView)
        addView(bottomNavigationView)
`);
  /* The applicator the gradient-icon pass rewrites — kept structurally
     identical to upstream at the three anchors it replaces. */
  const applicator = path.join(root, 'android/src/main/java/com/swmansion/rnscreens/gamma/tabs/appearance/TabsAppearanceApplicator.kt');
  fs.mkdirSync(path.dirname(applicator), { recursive: true });
  fs.writeFileSync(applicator, `internal class TabsAppearanceApplicator(
    private val bottomNavigationView: BottomNavigationView,
) {
    fun updateSharedAppearance(
        context: Context,
        tabBarAppearance: TabsAppearance?,
        isTabBarHidden: Boolean,
    ) {
        val iconDisabledColor = 0
        val iconSelectedColor = 1
        val iconFocusedColor = 2
        val iconNormalColor = 3
        val iconColors = intArrayOf(iconDisabledColor, iconSelectedColor, iconFocusedColor, iconNormalColor)
        bottomNavigationView.itemIconTintList = ColorStateList(states, iconColors)
    }

    fun updateMenuItemAppearance(
        menuItem: MenuItem,
        tabsScreen: TabsScreen,
    ) {
        val targetIcon = tabsScreen.icon
        if (menuItem.icon != targetIcon) {
            menuItem.icon = targetIcon
        }
    }
}
`);
  const gradle = path.join(root, 'android/build.gradle');
  fs.writeFileSync(gradle, `repositories {
    maven {
        url "\${reactNativeRootDir}/android"
    }
}
dependencies {
    implementation 'com.facebook.react:react-native:+'
}
`);
  return { root, file, gradle };
}

test('native blur patch is repeatable, samples the scene and never handles taps', () => {
  const f = fixture();
  try {
    patchNativeTabs(f.root);
    const kotlin = fs.readFileSync(f.file, 'utf8');
    const gradle = fs.readFileSync(f.gradle, 'utf8');
    assert.match(kotlin, /Build\.VERSION_CODES\.S/);
    assert.match(kotlin, /setupWith\(contentView\)\.setBlurRadius\(14f\)/);
    assert.match(kotlin, /isClickable = false/);
    assert.match(kotlin, /addView\(contentView\)[\s\S]*addView\(it\)[\s\S]*addView\(bottomNavigationView\)/);
    assert.match(kotlin, /setBlurAutoUpdate\(!newValue\)/);
    assert.match(gradle, /com\.github\.Dimezis:BlurView:version-2\.0\.4/);
    /* The gradient-icon pass rides along: the container tint is gone (a tint
       would flatten the baked Whisper ramp), the idle drawable is tinted
       directly, and the selected drawable is left carrying its own colours. */
    const applicatorPath = path.join(f.root, 'android/src/main/java/com/swmansion/rnscreens/gamma/tabs/appearance/TabsAppearanceApplicator.kt');
    const patched = fs.readFileSync(applicatorPath, 'utf8');
    assert.match(patched, /WHISPER_TAB_GRADIENT_ICON/);
    assert.match(patched, /bottomNavigationView\.itemIconTintList = null/);
    assert.match(patched, /tabsScreen\.selectedIcon\?\.mutate\(\)\?\.setTintList\(null\)/);
    assert.match(patched, /whisperIdleTintTargets/);
    patchNativeTabs(f.root);
    assert.equal(fs.readFileSync(f.file, 'utf8'), kotlin);
    assert.equal(fs.readFileSync(f.gradle, 'utf8'), gradle);
    assert.equal(fs.readFileSync(applicatorPath, 'utf8'), patched, "the gradient pass is idempotent");
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('upstream structural changes fail the build rather than silently omitting blur', () => {
  const f = fixture();
  try {
    fs.writeFileSync(f.gradle, 'unexpected gradle format');
    const before = fs.readFileSync(f.file, 'utf8');
    assert.throws(() => patchNativeTabs(f.root), /Unable to patch react-native-screens/);
    assert.equal(fs.readFileSync(f.file, 'utf8'), before);
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});
