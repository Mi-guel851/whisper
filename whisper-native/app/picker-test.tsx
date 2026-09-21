import ComingSoonScreen from "@/components/ComingSoonScreen";

/** Web-only developer fixture; kept resolvable so a copied test link never 404s on native. */
export default function PickerTestRoute() {
  return (
    <ComingSoonScreen
      title="Picker preview"
      body="This is a web-only developer preview. The production country picker lives in Complete profile."
      icon="list-outline"
    />
  );
}
