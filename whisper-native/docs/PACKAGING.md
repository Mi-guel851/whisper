# Packaging: the AAB, the APK, and why the delivery format matters most

The largest single size win available to this app is **not** a code change. It is
the choice between one universal APK (both ARM ABIs, every device) and the
per-device artifact Play actually delivers. This note records what is measured,
what is estimated, and what must be checked on a real build before anything ships.

## 1. What is in the artifact, by weight

Measured 2026-10-06 from the published Maven/AAR artifacts this project resolves
(`repo1.maven.org`, byte counts from the AAR index):

| Artifact | Size on disk | Note |
| --- | --- | --- |
| `org.jitsi:webrtc:124.0.0` (`react-native-webrtc`'s engine) | 20,527,501 B | one AAR containing **four** ABIs |
| `com.facebook.react:react-android:0.79.6` | 138,879,369 B | prefab payload double-counts across ABIs; not what lands in one slice |
| `com.facebook.react:hermes-android:0.79.6` | 67,361,820 B | same caveat |

A per-ABI `.so` proxy, measured from the `signalapp/libwebrtc-android` release
tree (the same upstream engine, different build):

| ABI | Stripped `.so` | zipped |
| --- | --- | --- |
| `arm64-v8a` | 6,933,880 B | 3,052,431 B |
| `armeabi-v7a` | 4,306,312 B | 2,621,995 B |

That is the mechanism behind the headline: **every ABI in a universal APK carries
its own full copy of WebRTC, Hermes and the shared C++ libraries.** Halving the
ABI count removes roughly half of the largest blocks in the file, which is why
the delivery format (`play`'s AAB, or `production`/`production-apk`'s APKs) is
worth more than any minification pass. It also means **voice calling is not why
the app is large** — calling is why *a universal APK* is, and only because the
same library is multiplied by the number of ABIs.

## 2. The five profiles

| Profile | Artifact | ABIs | R8 | Dev client | `.so` packaging |
| --- | --- | --- | --- | --- | --- |
| `development` | APK | both ARM | off | linked | compressed |
| `preview` | APK | both ARM | off | excluded | compressed |
| `production` | APK **universal** | both ARM | on | excluded | compressed |
| `production-apk` | APK **per ABI** | one per file | on | excluded | compressed |
| `play` | **AAB** | Play splits per device | on | excluded | uncompressed (16 KB) |

- **`production`** is the release APK you hand out, and the profile EAS uses when
  no `--profile` is passed: one file, both ARM ABIs, R8-shrunk. It is not the
  artifact you upload to Play — that upload has to be the bundle — but it is what
  a person installs straight from a link.
- **`production-apk`** is the same release split by ABI. `WHISPER_ABI_SPLIT=1`
  gives one file per ABI instead of one universal file, and the ABI to hand out
  is `arm64-v8a` for any phone from the last several years.
- **`play`** is the store build, and the only one that produces an `.aab`. Play's
  16 KB page-size requirement is a property of the libraries inside the bundle,
  so this is the build that stops compressing them (≈2 MB larger file, mapped
  directly by the loader).
- **`preview`** deliberately keeps R8 off. It is the control: same code as
  production with none of its shrinking, so a device-pass failure can be
  attributed in one build instead of two.

## 3. Device coverage, stated plainly

| ABI | Phones | Kept? |
| --- | --- | --- |
| `arm64-v8a` | every 64-bit Android phone (the overwhelming majority) | **yes** |
| `armeabi-v7a` | 32-bit phones, including low-end devices still in use in the target market | **yes** |
| `x86_64` | emulators and a handful of Intel tablets | only via `WHISPER_ABIS=…` |

Both ARM ABIs stay in the default build, so **no phone loses support**; the ABI
lever only decides how many slices the artifact is cut into. Dropping
`armeabi-v7a` is a product decision with a real user cost and is not made here.

## 4. Expected result (estimated, not measured here)

The Phase-1 audit's estimate for this codebase: a universal APK of roughly 70 MB
becomes roughly **26–34 MB per-device once the delivery format is fixed
(−40 % to −45 %)**. That figure is `ESTIMATED` from the artifact weights in §1
plus the audit's bucket analysis — no APK or AAB has been built in this
environment, so it must be replaced with a real number by building both profiles
once and running `npm run verify:apk` on each.

How to produce the two numbers:

```bash
# universal (both ARM ABIs), for the baseline
npm run apk && npm run verify:apk -- android/app/build/outputs/apk/release/app-release.apk

# per-ABI release
WHISPER_ABI_SPLIT=1 WHISPER_R8=1 WHISPER_NO_DEV_CLIENT=1 npm run apk
ls android/app/build/outputs/apk/release/            # one file per ABI
npm run verify:apk -- android/app/build/outputs/apk/release/app-arm64-v8a-release.apk
```

For the store build, inspect the AAB directly:

```bash
npx eas-cli build --platform android --profile play
# then, locally, to see what Play will deliver:
bundletool build-apks --bundle=app-release.aab --output=/tmp/whisper.apks
bundletool get-size total --apks=/tmp/whisper.apks
bundletool build-apks --bundle=app-release.aab --mode=universal --output=/tmp/universal.apks
# and run the verifier on an extracted APK (16 KB alignment lives here)
npm run verify:apk -- <extracted>/universal.apk
```

## 5. 16 KB page size — two halves, one of them ours

Android 15 introduced devices with 16 KB memory pages, and Play requires support
for them. The requirement has two independent halves:

1. **In the APK.** When libraries are stored uncompressed, each `.so` must start
   on a 16 KB boundary. `npm run verify:apk` reads this out of the ZIP directory
   for every uncompressed library and fails the artifact when a library is only
   4 KB aligned (the default `zipalign` pass) or not aligned at all. This is the
   half a build gets wrong silently, which is why it is checked.
2. **Inside the ELF.** The library's own `LOAD` segments must declare 16 KB
   alignment. That is decided when the `.so` is linked and cannot be read from
   the ZIP directory — use the NDK's `check_elf_alignment.sh`, or
   `llvm-objdump -p <lib>.so | grep LOAD`, when the store asks for proof. The
   libraries this app resolves (Hermes, `react-android`, Jitsi WebRTC) are
   prebuilt upstream; their alignment is a property of the version, not of this
   repository's Gradle config.

## 6. What has *not* been verified here

No APK or AAB has been built in this environment: there is no JDK, no Android
SDK, no Gradle and no `node_modules` for `whisper-native`, and `npm run check:env`
correctly fails on three unset `EXPO_PUBLIC_*` values plus the empty
`oauth_client` in `google-services.json`. Every byte count above is from a
published artifact, and every size claim about *this* app's output is
`ESTIMATED` until §4 is run on a machine with the toolchain.
