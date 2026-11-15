const fs = require("fs");
const path = require("path");
const { withXcodeProject, IOSConfig, createRunOncePlugin } = require("@expo/config-plugins");

const source = `#import <UIKit/UIKit.h>
#import <React/RCTBridge.h>
#import <React/RCTBridgeModule.h>
#import <React/RCTUIManager.h>

static UIView<UITextInput> *WhisperFocusedTextInput(UIView *view) {
  if (view.isFirstResponder && [view conformsToProtocol:@protocol(UITextInput)]) return (UIView<UITextInput> *)view;
  for (UIView *child in view.subviews) {
    UIView<UITextInput> *found = WhisperFocusedTextInput(child);
    if (found) return found;
  }
  return nil;
}

@interface WhisperTypingCaret : NSObject <RCTBridgeModule>
@property (nonatomic, weak) RCTBridge *bridge;
@end

@implementation WhisperTypingCaret
@synthesize bridge = _bridge;
RCT_EXPORT_MODULE(WhisperTypingCaret)
+ (BOOL)requiresMainQueueSetup { return YES; }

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
      resolve(@{ @"x": @(CGRectGetMidX(rect)), @"y": @(CGRectGetMidY(rect)), @"height": @(CGRectGetHeight(rect)) });
    } @catch (__unused NSException *exception) { resolve(nil); }
  });
}
@end
`;

function withWhisperTypingCaret(config) {
  return withXcodeProject(config, mod => {
    const projectName = mod.modRequest.projectName;
    const directory = path.join(mod.modRequest.platformProjectRoot, projectName);
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, "WhisperTypingCaret.m"), source);
    IOSConfig.XcodeUtils.addBuildSourceFileToGroup({ filepath: "WhisperTypingCaret.m", groupName: projectName, project: mod.modResults });
    return mod;
  });
}
module.exports = createRunOncePlugin(withWhisperTypingCaret, "withWhisperTypingCaret", "1.0.0");
