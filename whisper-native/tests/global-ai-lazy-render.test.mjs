import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const React = require("react");
const Renderer = require("react-test-renderer");
const loadTsx = require("./helpers/load-tsx.cjs");
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

test("the global AI panel starts on first use, retains state across routes, and resets for accounts", async () => {
  const env = { userId: "user-a", path: "/feed" };
  let mounts = 0, unmounts = 0;
  function Panel(props) {
    const [value, setValue] = React.useState("");
    React.useEffect(() => { mounts++; return () => { unmounts++; }; }, []);
    return React.createElement("AiPanel", { ...props, value, setValue });
  }
  const components = loadTsx(fileURLToPath(new URL("../components/GlobalWhispersAi.tsx", import.meta.url)), {
    "expo-router": { usePathname: () => env.path, useIsFocused: () => true },
    "react-native": { View: "View", StyleSheet: { create: (value) => value } },
    "react-native-safe-area-context": { useSafeAreaInsets: () => ({ bottom: 0 }) },
    "@/components/WhispersAi": { WhispersAi: Panel },
    "@/components/WhispersAiLauncher": { WhispersAiLauncher: (props) => React.createElement("AiLauncher", props) },
    "@/lib/session": { useSession: () => ({ userId: env.userId }) },
    "@/lib/theme": { TAB_BAR_SPACE: 60 },
  });
  const { GlobalWhispersAiProvider: Provider, GlobalWhispersAiScreen: Screen } = components;
  const tree = () => React.createElement(Provider, null, React.createElement(Screen, null, React.createElement("Content")));
  const originalError = console.error; console.error = () => {};
  let rendered;
  try {
    await Renderer.act(async () => { rendered = Renderer.create(tree()); });
    assert.equal(mounts, 0);
    assert.equal(rendered.root.findAllByType("AiPanel").length, 0);
    assert.equal(rendered.root.findAllByType("AiLauncher").length, 1);

    await Renderer.act(async () => { rendered.root.findByType("AiLauncher").props.onOpen(); });
    assert.equal(mounts, 1);
    assert.equal(rendered.root.findByType("AiPanel").props.open, true);
    await Renderer.act(async () => { rendered.root.findByType("AiPanel").props.setValue("retained"); });
    await Renderer.act(async () => { rendered.root.findByType("AiPanel").props.onOpenChange(false); });
    env.path = "/settings";
    await Renderer.act(async () => { rendered.update(tree()); });
    assert.equal(rendered.root.findByType("AiPanel").props.value, "retained");
    assert.equal(rendered.root.findByType("AiPanel").props.open, false);
    assert.equal(mounts, 1);

    env.path = "/conversation";
    await Renderer.act(async () => { rendered.update(tree()); });
    assert.equal(rendered.root.findAllByType("AiLauncher").length, 0);
    assert.equal(rendered.root.findByType("AiPanel").props.value, "retained");
    env.path = "/feed";
    await Renderer.act(async () => { rendered.update(tree()); });
    await Renderer.act(async () => { rendered.root.findByType("AiLauncher").props.onOpen(); });
    assert.equal(rendered.root.findByType("AiPanel").props.open, true);
    env.userId = "user-b";
    await Renderer.act(async () => { rendered.update(tree()); });
    assert.equal(unmounts, 1);
    assert.equal(rendered.root.findAllByType("AiPanel").length, 0);
    // A direct A -> B -> A switch (without opening the panel as B) must not
    // resurrect A's formerly-open panel from stale provider state.
    env.userId = "user-a";
    await Renderer.act(async () => { rendered.update(tree()); });
    assert.equal(rendered.root.findAllByType("AiPanel").length, 0);
    env.userId = "user-b";
    await Renderer.act(async () => { rendered.update(tree()); });
    await Renderer.act(async () => { rendered.root.findByType("AiLauncher").props.onOpen(); });
    assert.equal(mounts, 2);
    assert.equal(rendered.root.findByType("AiPanel").props.value, "");

    const { openAiForPost } = require("../../shared/aiContext.ts");
    const postId = "11111111-1111-4111-8111-111111111111";
    await Renderer.act(async () => { openAiForPost(postId, "A public post"); });
    assert.equal(rendered.root.findByType("AiPanel").props.postContext.postId, postId);
    assert.equal(rendered.root.findByType("AiPanel").props.open, true);
    assert.equal(rendered.root.findByType("AiPanel").props.value, "");
    await Renderer.act(async () => { rendered.root.findByType("AiPanel").props.setValue("post discussion"); });
    await Renderer.act(async () => { rendered.root.findByType("AiPanel").props.onRemovePostContext(); });
    assert.equal(rendered.root.findByType("AiPanel").props.postContext, null);
    assert.equal(rendered.root.findByType("AiPanel").props.value, "", "removing a post clears its conversation context");

    env.userId = null;
    await Renderer.act(async () => { rendered.update(tree()); });
    env.userId = "user-b";
    await Renderer.act(async () => { rendered.update(tree()); });
    assert.equal(rendered.root.findAllByType("AiPanel").length, 0, "sign-out resets the lazy session even for the same account");
  } finally {
    if (rendered) await Renderer.act(async () => rendered.unmount());
    console.error = originalError;
  }
});
