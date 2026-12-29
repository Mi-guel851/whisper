function Link({ href, children, ...rest }) {
  const React = require("react");
  return React.createElement("a", { ...rest, href: typeof href === "string" ? href : href?.pathname ?? "#" }, children);
}
module.exports = Link;
module.exports.default = Link;
