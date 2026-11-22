const fs = require("fs");
const path = require("path");
const { withXcodeProject, IOSConfig, createRunOncePlugin } = require("@expo/config-plugins");

const source = `#import <UIKit/UIKit.h>
#import <React/RCTBridge.h>
#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>
#import <ImageIO/ImageIO.h>
#import <objc/runtime.h>
#import <React/UIView+React.h>
#import <React/RCTUIManager.h>

static BOOL WhisperIsComposer(UIView *view) {
  for (UIView *node = view; node; node = node.superview) {
    if ([node.nativeID isEqualToString:@"whisper-dm-composer"]) return YES;
    // Fabric stores nativeId on RCTViewComponentView, Paper uses nativeID.
    if ([node respondsToSelector:NSSelectorFromString(@"nativeId")] && [[node valueForKey:@"nativeId"] isEqualToString:@"whisper-dm-composer"]) return YES;
  }
  return NO;
}
static IMP WhisperOriginalPaste;
static IMP WhisperOriginalCanPerform;
static void WhisperPasteImage(id self, SEL command, id sender) {
  if (WhisperIsComposer(self) && UIPasteboard.generalPasteboard.hasImages) {
    [[NSNotificationCenter defaultCenter] postNotificationName:@"WhisperComposerImagePasteRequest" object:self];
    return;
  }
  ((void (*)(id, SEL, id))WhisperOriginalPaste)(self, command, sender);
}
static BOOL WhisperCanPerform(id self, SEL command, SEL action, id sender) {
  if (action == @selector(paste:) && WhisperIsComposer(self) && UIPasteboard.generalPasteboard.hasImages && ![[self valueForKey:@"contextMenuHidden"] boolValue]) return YES;
  return ((BOOL (*)(id, SEL, SEL, id))WhisperOriginalCanPerform)(self, command, action, sender);
}
static void WhisperInstallComposerPaste(void) {
  // RCTUITextView is in RN's precompiled framework too. Intercept only the
  // opted-in multiline composer; every other action calls the original IMP.
  if (WhisperOriginalPaste) return;
  Class textView = NSClassFromString(@"RCTUITextView");
  Method paste = class_getInstanceMethod(textView, @selector(paste:));
  Method menu = class_getInstanceMethod(textView, @selector(canPerformAction:withSender:));
  if (paste && menu) {
    WhisperOriginalPaste = method_setImplementation(paste, (IMP)WhisperPasteImage);
    WhisperOriginalCanPerform = method_setImplementation(menu, (IMP)WhisperCanPerform);
  }
}

static UIView<UITextInput> *WhisperFocusedTextInput(UIView *view) {
  if (view.isFirstResponder && [view conformsToProtocol:@protocol(UITextInput)]) return (UIView<UITextInput> *)view;
  for (UIView *child in view.subviews) {
    UIView<UITextInput> *found = WhisperFocusedTextInput(child);
    if (found) return found;
  }
  return nil;
}

@interface WhisperTypingCaret : RCTEventEmitter <RCTBridgeModule> {
  BOOL _whisperObserving;
  BOOL _whisperPasteBusy;
}
@end

@implementation WhisperTypingCaret
RCT_EXPORT_MODULE(WhisperTypingCaret)
+ (BOOL)requiresMainQueueSetup { return YES; }
- (dispatch_queue_t)methodQueue { return dispatch_get_main_queue(); }

- (NSArray<NSString *> *)supportedEvents { return @[@"WhisperComposerImagePaste"]; }
- (void)startObserving {
  WhisperInstallComposerPaste();
  _whisperObserving = YES;
  [[NSNotificationCenter defaultCenter] addObserver:self selector:@selector(pasteComposerImage:) name:@"WhisperComposerImagePasteRequest" object:nil];
}
- (void)stopObserving {
  _whisperObserving = NO;
  [[NSNotificationCenter defaultCenter] removeObserver:self name:@"WhisperComposerImagePasteRequest" object:nil];
}
- (void)pasteComposerImage:(NSNotification *)note {
  if (_whisperPasteBusy || !_whisperObserving) return;
  _whisperPasteBusy = YES;
  __weak UIView *sourceInput = note.object;
  // Only the user's explicit Paste action reads the clipboard. Decode a
  // thumbnail on a worker queue, never a full-resolution UIImage on main.
  UIPasteboard *pasteboard = UIPasteboard.generalPasteboard;
  NSData *data = nil;
  for (NSString *type in @[@"public.png", @"public.jpeg", @"public.heic", @"com.compuserve.gif", @"org.webmproject.webp"]) {
    data = [pasteboard dataForPasteboardType:type];
    if (data) break;
  }
  if (!data || data.length > 16 * 1024 * 1024) {
    _whisperPasteBusy = NO;
    [self sendEventWithName:@"WhisperComposerImagePaste" body:@{@"target":@"whisper-dm-composer", @"error":@YES}];
    return;
  }
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
    @autoreleasepool {
      CGImageSourceRef source = CGImageSourceCreateWithData((__bridge CFDataRef)data, NULL);
      CGImageRef image = source ? CGImageSourceCreateThumbnailAtIndex(source, 0, (__bridge CFDictionaryRef)@{
        (id)kCGImageSourceCreateThumbnailFromImageAlways:@YES,
        (id)kCGImageSourceCreateThumbnailWithTransform:@YES,
        (id)kCGImageSourceThumbnailMaxPixelSize:@2048,
        (id)kCGImageSourceShouldCacheImmediately:@YES
      }) : NULL;
      if (source) CFRelease(source);
      NSData *jpeg = image ? UIImageJPEGRepresentation([UIImage imageWithCGImage:image], .9) : nil;
      NSUInteger width = image ? CGImageGetWidth(image) : 0;
      NSUInteger height = image ? CGImageGetHeight(image) : 0;
      if (image) CGImageRelease(image);
      NSURL *url = [NSURL fileURLWithPath:[NSTemporaryDirectory() stringByAppendingPathComponent:[NSString stringWithFormat:@"whisper-paste-%@.jpg", NSUUID.UUID.UUIDString]]];
      BOOL saved = jpeg && [jpeg writeToURL:url options:NSDataWritingAtomic error:nil];
      dispatch_async(dispatch_get_main_queue(), ^{
        self->_whisperPasteBusy = NO;
        if (!self->_whisperObserving || !sourceInput.isFirstResponder || !WhisperIsComposer(sourceInput)) { if (saved) [[NSFileManager defaultManager] removeItemAtURL:url error:nil]; return; }
        NSDictionary *payload = saved ? @{@"target":@"whisper-dm-composer", @"uri":url.absoluteString, @"width":@(width), @"height":@(height)} : @{@"target":@"whisper-dm-composer", @"error":@YES};
        [self sendEventWithName:@"WhisperComposerImagePaste" body:payload];
      });
    }
  });
}

RCT_REMAP_METHOD(measureTypingCaret,
                 measureTypingCaret:(nonnull NSNumber *)tag
                 resolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject) {
  dispatch_async(dispatch_get_main_queue(), ^{
    @try {
      UIView *root = [self.bridge.uiManager viewForReactTag:tag];
      UIView<UITextInput> *input = WhisperFocusedTextInput(root);
      if (!input || !input.window || !input.selectedTextRange) { resolve(nil); return; }
      if ([input conformsToProtocol:@protocol(UITextInputTraits)] && [(id<UITextInputTraits>)input isSecureTextEntry]) { resolve(nil); return; }
      CGRect caret = [input caretRectForPosition:input.selectedTextRange.end];
      CGRect rect = [input convertRect:caret toView:input.window];
      CGRect local = [input convertRect:caret toView:root];
      resolve(@{ @"x": @(CGRectGetMidX(rect)), @"y": @(CGRectGetMidY(rect)), @"height": @(CGRectGetHeight(rect)), @"localX": @(CGRectGetMinX(local)), @"localY": @(CGRectGetMaxY(local) - 2) });
    } @catch (__unused NSException *exception) { resolve(nil); }
  });
}
@end
`;

function withWhisperTypingCaret(config) {
  return withXcodeProject(config, mod => {
    if (!mod.modResults.hasFile("System/Library/Frameworks/ImageIO.framework")) mod.modResults.addFramework("ImageIO.framework");
    const projectName = mod.modRequest.projectName;
    const directory = path.join(mod.modRequest.platformProjectRoot, projectName);
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, "WhisperTypingCaret.m"), source);
    IOSConfig.XcodeUtils.addBuildSourceFileToGroup({ filepath: "WhisperTypingCaret.m", groupName: projectName, project: mod.modResults });
    return mod;
  });
}
module.exports = createRunOncePlugin(withWhisperTypingCaret, "withWhisperTypingCaret", "1.0.0");

module.exports.source = source;
