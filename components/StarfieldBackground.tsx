/**
 * StarfieldBackground — the app's global theme background.
 *
 * A server component on purpose: it renders four static nodes and zero
 * JavaScript ships for it. All painting and (subtle) motion is CSS in
 * `app/starfield.css`; the star tiles themselves are generated once by
 * `scripts/generate-starfield.mjs`.
 *
 * Mounted exactly once, in the root layout, outside `app/template.tsx` so
 * the route fade can never take it with it. `aria-hidden` + `pointer-events:
 * none` (in CSS): it is decoration and must never intercept input or
 * assistive tech.
 */
export default function StarfieldBackground() {
  return (
    <div className="starfield" aria-hidden="true">
      <div className="starfield-layer starfield-layer-far" />
      <div className="starfield-layer starfield-layer-mid" />
      <div className="starfield-layer starfield-layer-near" />
    </div>
  );
}
