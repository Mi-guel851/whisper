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
    patchNativeTabs(f.root);
    assert.equal(fs.readFileSync(f.file, 'utf8'), kotlin);
    assert.equal(fs.readFileSync(f.gradle, 'utf8'), gradle);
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
