/**
 * `next/link` as an anchor, for server-rendering the real page components under
 * Node. The crawler-facing contract is the markup (an <a href>), not Next's
 * client-side prefetch, so this is the whole stub.
 */
function Link({ href, children, replace, prefetch, scroll, shallow, passHref, legacyBehavior, locale, ...rest }) {
  const target = typeof href === "string" ? href : href?.pathname ?? "#";
  const React = require("react");
  return React.createElement("a", { ...rest, href: target }, children);
}

module.exports = Link;
module.exports.default = Link;
