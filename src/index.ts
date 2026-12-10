import { findByProps, findByStoreName } from "@vendetta/metro";
import { before, instead } from "@vendetta/patcher";
import { showToast } from "@vendetta/ui/toasts";
import { logger } from "@vendetta";

const VOICE_STATE_UPDATE_OPCODE = 4;

const GatewayConnectionStore = findByStoreName("GatewayConnectionStore");
const VoiceActions = findByProps("toggleSelfDeaf");

const DOUBLE_TAP_MS = 350; // a second deafen press within this window means real deafen

// pressing Discord's deafen button flips this instead of really deafening
let fake = false;
let unpatches: Array<() => boolean> = [];
let loggedFirstHit = false;
let taps = 0;
let tapTimer: ReturnType<typeof setTimeout> | null = null;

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
      if (!fake || opcode !== VOICE_STATE_UPDATE_OPCODE || !payload || typeof payload !== "object") return;
      args[1] = { ...payload, self_deaf: true, self_mute: true };
      logFirstHit("op 4 via send", args[1]);
    }));
  }

  const voiceStateOwner = findMethodOwner(socket, "voiceStateUpdate");
  if (voiceStateOwner) {
    unpatches.push(before("voiceStateUpdate", voiceStateOwner, (args: any[]) => {
      const [state] = args;
      if (!fake || !state || typeof state !== "object") return;
      args[0] = { ...state, selfDeaf: true, selfMute: true };
      logFirstHit("voiceStateUpdate", args[0]);
    }));
  }

  if (!unpatches.length) {
    throw new Error(`fakedeafen: no send/voiceStateUpdate on gateway socket. methods: ${listMethodNames(socket)}`);
  }
}

// Two real toggles net to no local deafen change, so you keep hearing, but each
// one resends op 4 — the last carries the current `fake` state through the patch.
// Must get the unpatched toggle: calling the patched one would re-enter here.
function resendVoiceState(toggle: unknown) {
  if (typeof toggle !== "function") {
    logger.error("fakedeafen: toggleSelfDeaf gone, server updates on next voice change");
    return;
  }
  const owner = findMethodOwner(VoiceActions, "toggleSelfDeaf") ?? VoiceActions;
  toggle.call(owner);
  toggle.call(owner);
}

function patchDeafenButton() {
  const owner = findMethodOwner(VoiceActions, "toggleSelfDeaf") ?? VoiceActions;
  if (!owner?.toggleSelfDeaf) throw new Error("fakedeafen: toggleSelfDeaf action not found");

  // swallow the press and wait out the window: one tap = fake, two taps = real
  unpatches.push(instead("toggleSelfDeaf", owner, (_args: any[], orig: unknown) => {
    taps++;
    if (tapTimer != null) return;
    tapTimer = setTimeout(() => {
      const count = taps;
      taps = 0;
      tapTimer = null;
      if (count >= 2) {
        fake = false; // real deafen reports the true state, so the gateway patch stays out
        if (typeof orig === "function") (orig as () => void)();
        showToast?.("Real deafen");
      } else {
        fake = !fake;
        resendVoiceState(orig);
        showToast?.(`Fake deafen ${fake ? "on" : "off"}`);
      }
    }, DOUBLE_TAP_MS);
  }));
}

export default {
  onLoad() {
    patchGateway();
    patchDeafenButton();
  },
  onUnload() {
    if (tapTimer != null) {
      clearTimeout(tapTimer);
      tapTimer = null;
    }
    taps = 0;
    unpatches.forEach(unpatch => unpatch());
    unpatches = [];
    if (fake) {
      fake = false;
      // patch is gone now, so this is the real toggle
      const owner = findMethodOwner(VoiceActions, "toggleSelfDeaf") ?? VoiceActions;
      resendVoiceState(owner?.toggleSelfDeaf);
    }
  },
};
