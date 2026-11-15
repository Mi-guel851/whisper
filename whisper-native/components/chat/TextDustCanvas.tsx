import { StyleSheet, type View } from "react-native";
import type { RefObject } from "react";
import type { SharedValue } from "react-native-reanimated";
import { Canvas, Fill, ImageShader, makeImageFromView, Shader, Skia, type SkImage, type SkRuntimeEffect } from "@shopify/react-native-skia";
// A single GPU pass erodes the original text pixels into fine drifting grains.
// No particle Views, JS frame loop, bitmap serialization or filesystem writes.
const SOURCE = `uniform shader picture;
uniform float progress;
uniform float2 size;
uniform float direction;
float grain(float2 p) { return fract(sin(dot(p, float2(127.1, 311.7))) * 43758.5453); }
half4 main(float2 xy) {
  float p = clamp(progress, 0.0, 1.0);
  float d = direction > 0.0 ? xy.x : size.x - xy.x;
  float edge = p * (size.x + 48.0) - 24.0;
  float erosion = clamp((edge - d) / 48.0 + 0.5, 0.0, 1.0);
  float noise = grain(floor(xy / 1.25));
  float alive = smoothstep(erosion - 0.025, erosion + 0.025, noise);
  if (p <= 0.0) alive = 1.0;
  if (p >= 1.0) alive = 0.0;
  float2 drift = float2(direction * erosion * 20.0, -erosion * (10.0 + noise * 12.0));
  float2 sampleAt = xy - drift;
  half4 color = picture.eval(sampleAt);
  float inside = step(0.0, sampleAt.x) * step(sampleAt.x, size.x) * step(0.0, sampleAt.y) * step(sampleAt.y, size.y);
  return color * half(alive * inside);
}`;
let effect: SkRuntimeEffect | null | undefined;
function dustEffect() { if (effect === undefined) { try { effect = Skia.RuntimeEffect.Make(SOURCE); } catch { effect = null; } } return effect; }

export async function captureTextDust(node: RefObject<View | null>) {
  const source = dustEffect();
  if (!source) return null;
  const image = await makeImageFromView(node);
  return image ? { image, source } : null;
}
export function TextDustCanvas({ image, source, width, height, uniforms }: {
  image: SkImage; source: SkRuntimeEffect; width: number; height: number;
  uniforms: SharedValue<{ progress: number; size: number[]; direction: number }>;
}) {
  return <Canvas pointerEvents="none" accessible={false} style={[StyleSheet.absoluteFill, { width, height }]}>
    <Fill><Shader source={source} uniforms={uniforms}>
      <ImageShader image={image} fit="fill" rect={{ x: 0, y: 0, width, height }} tx="decal" ty="decal" />
    </Shader></Fill>
  </Canvas>;
}
