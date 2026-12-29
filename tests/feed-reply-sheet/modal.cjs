/** The house Modal, stubbed: it portals, and portals do not server-render. */
const React = require("react");
function Modal({ open, children, title, description }) {
  if (!open) return null;
  return React.createElement("div", { role: "dialog", "aria-label": title, "data-description": description }, children);
}
module.exports = Modal;
module.exports.default = Modal;
