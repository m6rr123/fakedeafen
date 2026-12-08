import { findByProps, findByStoreName } from "@vendetta/metro";
import { before } from "@vendetta/patcher";
import { logger } from "@vendetta";

const VOICE_STATE_UPDATE_OPCODE = 4;

const GatewayConnectionStore = findByStoreName("GatewayConnectionStore");
const SelectedChannelStore = findByStoreName("SelectedChannelStore");
const VoiceActions = findByProps("toggleSelfDeaf");

let unpatches: Array<() => boolean> = [];
let loggedFirstHit = false;

// desktop keeps methods on the prototype, iOS builds have them as own instance
// properties, so patch wherever the chain actually defines the function
function findMethodOwner(obj: any, name: string): any {
  for (let o = obj; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
    if (Object.prototype.hasOwnProperty.call(o, name) && typeof o[name] === "function") return o;
  }
}

function listMethodNames(obj: any): string {
  const names = new Set<string>();
  for (let o = obj; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
    for (const name of Object.getOwnPropertyNames(o)) {
      try {
        if (typeof o[name] === "function" && name !== "constructor") names.add(name);
      } catch {}
    }
  }
  return [...names].join(", ");
}

function logFirstHit(label: string, payload: unknown) {
  if (loggedFirstHit) return;
  loggedFirstHit = true;
  logger.log(`fakedeafen: rewrote ${label}`, JSON.stringify(payload));
}

function patchGateway() {
  const socket = GatewayConnectionStore?.getSocket?.();
  if (!socket) throw new Error("fakedeafen: GatewayConnectionStore.getSocket() returned nothing");

  // copy payloads rather than mutate: callers may keep them as local state
  const sendOwner = findMethodOwner(socket, "send");
  if (sendOwner) {
    unpatches.push(before("send", sendOwner, (args: any[]) => {
      const [opcode, payload] = args;
      if (opcode !== VOICE_STATE_UPDATE_OPCODE || !payload || typeof payload !== "object") return;
      args[1] = { ...payload, self_deaf: true, self_mute: true };
      logFirstHit("op 4 via send", args[1]);
    }));
  }

  const voiceStateOwner = findMethodOwner(socket, "voiceStateUpdate");
  if (voiceStateOwner) {
    unpatches.push(before("voiceStateUpdate", voiceStateOwner, (args: any[]) => {
      const [state] = args;
      if (!state || typeof state !== "object") return;
      args[0] = { ...state, selfDeaf: true, selfMute: true };
      logFirstHit("voiceStateUpdate", args[0]);
    }));
  }

  if (!unpatches.length) {
    throw new Error(`fakedeafen: no send/voiceStateUpdate on gateway socket. methods: ${listMethodNames(socket)}`);
  }
}

// Forces a fresh op 4 so the server picks up the new state now, not at the next
// voice state change. Two toggles leave local deafen where it started.
function resyncVoiceState() {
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
    patchGateway();
    resyncVoiceState();
  },
  onUnload() {
    const wasPatched = unpatches.length > 0;
    unpatches.forEach(unpatch => unpatch());
    unpatches = [];
    if (wasPatched) resyncVoiceState();
  },
};
