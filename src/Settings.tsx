import { React } from "@vendetta/metro/common";
import { storage } from "@vendetta/plugin";
import { useProxy } from "@vendetta/storage";
import { Forms } from "@vendetta/ui/components";
import { resyncVoiceState } from "./index";

const { FormSection, FormSwitchRow } = Forms;

export default function Settings() {
  useProxy(storage);

  return (
    <FormSection title="Fake Deafen">
      <FormSwitchRow
        label="Enabled"
        subLabel="Server sees you deafened and muted; you still hear the channel."
        value={storage.enabled}
        onValueChange={(value: boolean) => {
          storage.enabled = value;
          resyncVoiceState();
        }}
      />
    </FormSection>
  );
}
