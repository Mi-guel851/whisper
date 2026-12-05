/**
 * WHISPER'S OWN BLUR VIEW — iOS.
 *
 * A `UIVisualEffectView` with a `UIBlurEffect` material: the same view UIKit
 * uses for its own chrome, so the blur is the OS's, runs on the render server
 * and needs no JS after mount.
 *
 * `intensity` cannot tune a `UIBlurEffect` (Apple fixes each material's radius),
 * so it selects the material *family* — the thin variants for list surfaces,
 * the regular ones for chrome — and `tint` selects light or dark. That is the
 * one honest mapping: the alternative is a private API.
 *
 * GENERATED INTO ios/<project>/ BY plugins/withWhisperNativeChrome.js.
 */
#import <UIKit/UIKit.h>
#import <React/RCTViewManager.h>

@interface WhisperNativeBlurView : UIView
@property (nonatomic, copy) NSString *tintName;
@property (nonatomic, copy) NSString *method;
@property (nonatomic, assign) CGFloat intensity;
@property (nonatomic, strong) UIColor *overlayColor;
@end

@implementation WhisperNativeBlurView {
  UIVisualEffectView *_effectView;
  UIView *_wash;
}

- (instancetype)initWithFrame:(CGRect)frame {
  if (self = [super initWithFrame:frame]) {
    _tintName = @"dark";
    _method = @"dimezisBlurViewSdk31Plus";
    _intensity = 20;
    self.backgroundColor = [UIColor clearColor];
    self.clipsToBounds = YES;
    [self rebuildEffect];
  }
  return self;
}

- (BOOL)isLightTint {
  return [_tintName hasPrefix:@"light"];
}

- (void)setTintName:(NSString *)tintName {
  _tintName = [tintName copy] ?: @"dark";
  [self rebuildEffect];
}

- (void)setMethod:(NSString *)method {
  _method = [method copy] ?: @"dimezisBlurViewSdk31Plus";
  [self rebuildEffect];
}

- (void)setIntensity:(CGFloat)intensity {
  _intensity = intensity;
  [self rebuildEffect];
}

- (void)setOverlayColor:(UIColor *)overlayColor {
  _overlayColor = overlayColor;
  [self rebuildEffect];
}

- (UIBlurEffectStyle)effectStyle {
  BOOL light = [self isLightTint];
  /* Thin material for list-tier radii, regular for chrome. */
  if (_intensity <= 30) {
    return light ? UIBlurEffectStyleSystemUltraThinMaterialLight
                 : UIBlurEffectStyleSystemUltraThinMaterialDark;
  }
  if (_intensity <= 60) {
    return light ? UIBlurEffectStyleSystemThinMaterialLight
                 : UIBlurEffectStyleSystemThinMaterialDark;
  }
  return light ? UIBlurEffectStyleSystemMaterialLight
               : UIBlurEffectStyleSystemMaterialDark;
}

- (void)rebuildEffect {
  [_effectView removeFromSuperview];
  _effectView = nil;
  [_wash removeFromSuperview];
  _wash = nil;

  BOOL wantsBlur = ![_method isEqualToString:@"none"] && _intensity > 0;
  if (wantsBlur) {
    UIBlurEffect *effect = [UIBlurEffect effectWithStyle:[self effectStyle]];
    _effectView = [[UIVisualEffectView alloc] initWithEffect:effect];
    _effectView.frame = self.bounds;
    _effectView.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    _effectView.userInteractionEnabled = NO;
    [self insertSubview:_effectView atIndex:0];
  } else {
    self.backgroundColor = [self isLightTint]
      ? [UIColor colorWithWhite:1.0 alpha:0.66]
      : [UIColor colorWithRed:8.0 / 255.0 green:8.0 / 255.0 blue:12.0 / 255.0 alpha:0.62];
  }

  UIColor *wash = _overlayColor;
  if (!wash || CGColorGetAlpha(wash.CGColor) <= 0.0) {
    wash = [self isLightTint]
      ? [UIColor colorWithWhite:1.0 alpha:0.25]
      : [UIColor colorWithWhite:0.0 alpha:0.22];
  }
  _wash = [[UIView alloc] initWithFrame:self.bounds];
  _wash.backgroundColor = wash;
  _wash.userInteractionEnabled = NO;
  _wash.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
  [self insertSubview:_wash atIndex:wantsBlur ? 1 : 0];
}

- (void)layoutSubviews {
  [super layoutSubviews];
  _effectView.frame = self.bounds;
  _wash.frame = self.bounds;
  /* Declared children sit above the material and its wash. */
  NSUInteger base = _effectView ? (_wash ? 2 : 1) : (_wash ? 1 : 0);
  for (UIView *child in self.subviews) {
    if (child == _effectView || child == _wash) continue;
    [self bringSubviewToFront:child];
  }
  (void)base;
}

@end

@interface WhisperNativeBlurViewManager : RCTViewManager
@end

@implementation WhisperNativeBlurViewManager

RCT_EXPORT_MODULE(NativeBlurView)

- (UIView *)view {
  return [[WhisperNativeBlurView alloc] initWithFrame:CGRectZero];
}

RCT_EXPORT_VIEW_PROPERTY(tint, NSString)
RCT_EXPORT_VIEW_PROPERTY(blurMethod, NSString)
RCT_EXPORT_VIEW_PROPERTY(intensity, CGFloat)
RCT_EXPORT_VIEW_PROPERTY(blurReductionFactor, CGFloat)
RCT_EXPORT_VIEW_PROPERTY(overlayColor, UIColor)

@end
