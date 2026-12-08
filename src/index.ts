import { findByProps, findByStoreName } from "@vendetta/metro";
import { before } from "@vendetta/patcher";
import { storage } from "@vendetta/plugin";
import { logger } from "@vendetta";
import Settings from "./Settings";

const VOICE_STATE_UPDATE_OPCODE = 4;

const GatewayConnectionStore = findByStoreName("GatewayConnectionStore");
const SelectedChannelStore = findByStoreName("SelectedChannelStore");
const VoiceActions = findByProps("toggleSelfDeaf");

storage.enabled ??= false;

let unpatchSend: (() => boolean) | undefined;
let loggedFirstHit = false;

function patchGatewaySend() {
  const socket = GatewayConnectionStore?.getSocket?.();
  if (!socket) {
    logger.error("fakedeafen: gateway socket not found, plugin inactive");
    return;
  }

  // patch the prototype, not the instance: Discord builds a new socket on every reconnect
  const proto = Object.getPrototypeOf(socket);
  unpatchSend = before("send", proto, (args: any[]) => {
    const [opcode, payload] = args;
    if (!storage.enabled || opcode !== VOICE_STATE_UPDATE_OPCODE || !payload) return;

    // copy rather than mutate: the caller may keep this object as local state
    args[1] = { ...payload, self_deaf: true, self_mute: true };
    if (!loggedFirstHit) {
      loggedFirstHit = true;
      logger.log("fakedeafen: rewrote op 4", JSON.stringify(args[1]));
    }
  });
}

// Forces a fresh op 4 so the server picks up the new state now, not at the next
// voice state change. Two toggles leave local deafen where it started.
export function resyncVoiceState() {
  if (!SelectedChannelStore?.getVoiceChannelId?.()) return;
  if (!VoiceActions?.toggleSelfDeaf) {
    logger.error("fakedeafen: toggleSelfDeaf not found, change applies on next voice update");
    return;
  }
  VoiceActions.toggleSelfDeaf();
  VoiceActions.toggleSelfDeaf();
}

export default {
  onLoad() {
    patchGatewaySend();
    if (storage.enabled) resyncVoiceState();
  },
  onUnload() {
    unpatchSend?.();
    unpatchSend = undefined;
    if (storage.enabled) resyncVoiceState();
  },
  settings: Settings,
};
