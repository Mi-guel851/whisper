import { NativeModules, Platform } from "react-native";
import { manipulateAsync, SaveFormat } from "expo-image-manipulator";
import { prepareEditorImageCore, type PreparedEditorImage } from "./prepareEditorImageCore";

export type { PreparedEditorImage } from "./prepareEditorImageCore";

/** Old Android binaries without the bounded native decoder fail safely rather
 * than feeding a huge source to the full-resolution manipulator. */
export async function prepareEditorImage(uri: string, width: number, height: number, maxSide: number): Promise<PreparedEditorImage> {
  const bridge = NativeModules.WhisperPhotoPrep as { prepare?: (uri: string, side: number) => Promise<PreparedEditorImage> } | undefined;
  return prepareEditorImageCore(uri, width, height, maxSide, {
    platform: Platform.OS,
    prepareAndroid: bridge?.prepare ? (input, side) => bridge.prepare!(input, side) : undefined,
    resize: (input, w, h) => manipulateAsync(input, [{ resize: { width: w, height: h } }], { compress: 0.95, format: SaveFormat.JPEG }),
  });
}
