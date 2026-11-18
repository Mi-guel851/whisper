import type { AnimationObject } from "lottie-react-native";
import type { EmojiArtwork } from "../../shared/lottieEmoji";
/** Static requires let Metro package the artwork offline; switch arms evaluate
 * only the selected composition, not the entire catalogue. */
export function nativeEmojiSource(id: EmojiArtwork["id"]): AnimationObject {
  switch (id) {
    case "1f389": return require("../../shared/emoji-lottie/1f389.json");
    case "1f44d": return require("../../shared/emoji-lottie/1f44d.json");
    case "1f44f": return require("../../shared/emoji-lottie/1f44f.json");
    case "1f494": return require("../../shared/emoji-lottie/1f494.json");
    case "1f49c": return require("../../shared/emoji-lottie/1f49c.json");
    case "1f4af": return require("../../shared/emoji-lottie/1f4af.json");
    case "1f525": return require("../../shared/emoji-lottie/1f525.json");
    case "1f602": return require("../../shared/emoji-lottie/1f602.json");
    case "1f604": return require("../../shared/emoji-lottie/1f604.json");
    case "1f609": return require("../../shared/emoji-lottie/1f609.json");
    case "1f60d": return require("../../shared/emoji-lottie/1f60d.json");
    case "1f60e": return require("../../shared/emoji-lottie/1f60e.json");
    case "1f618": return require("../../shared/emoji-lottie/1f618.json");
    case "1f621": return require("../../shared/emoji-lottie/1f621.json");
    case "1f622": return require("../../shared/emoji-lottie/1f622.json");
    case "1f62d": return require("../../shared/emoji-lottie/1f62d.json");
    case "1f62e": return require("../../shared/emoji-lottie/1f62e.json");
    case "1f631": return require("../../shared/emoji-lottie/1f631.json");
    case "1f633": return require("../../shared/emoji-lottie/1f633.json");
    case "1f64f": return require("../../shared/emoji-lottie/1f64f.json");
    case "1f923": return require("../../shared/emoji-lottie/1f923.json");
    case "1f970": return require("../../shared/emoji-lottie/1f970.json");
    case "1f973": return require("../../shared/emoji-lottie/1f973.json");
    case "2764_fe0f": return require("../../shared/emoji-lottie/2764_fe0f.json");
  }
}
