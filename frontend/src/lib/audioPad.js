const STUDIO_ORIGIN = 'http://127.0.0.1:8000';

function readRecordingDevices(result) {
  if (Array.isArray(result)) {
    return { devices: result[0] || [], selected: result[1] || null };
  }
  return {
    devices: result?.first || result?.devices || [],
    selected: result?.second || result?.selected || null,
  };
}

export function hasAudioPadBridge() {
  return typeof window.getTabs === 'function'
    && typeof window.getSettings === 'function'
    && typeof window.changeSettings === 'function';
}

export async function readAudioPadRoute() {
  if (!hasAudioPadBridge()) return { available: false, ready: true };

  const [settings, recordingResult, cableInstalled, cableConfigured, outputName, outputs] = await Promise.all([
    window.getSettings(),
    window.getRecordingDevices?.() ?? null,
    window.isVBCableInstalled?.() ?? false,
    window.isVBCableProperlySetup?.() ?? false,
    window.getMicInjectionOutputDevice?.() ?? '',
    window.getOutputs?.() ?? [],
  ]);
  const { devices, selected } = readRecordingDevices(recordingResult);
  const mic = selected || devices[0] || null;
  const soundboardRouted = Boolean(outputName && settings?.outputs?.includes(outputName));

  return {
    available: true,
    settings,
    devices,
    mic,
    micName: mic?.name || '',
    micGuid: mic?.guid || mic?.id || '',
    cableInstalled: Boolean(cableInstalled),
    cableConfigured: Boolean(cableConfigured),
    outputName,
    outputs,
    soundboardRouted,
    ready: Boolean(cableInstalled && cableConfigured && outputName && soundboardRouted),
  };
}

function setupError(code) {
  const messages = {
    vb_cable_not_installed: 'Install the VB-Audio Virtual Cable once, then restart VoicePad.',
    playback_through_failed: 'Windows could not connect the default microphone to the shared cable.',
    listen_failed: 'Windows could not enable microphone passthrough to the shared cable.',
    backend_not_found: 'AudioPad’s Windows audio controller is unavailable.',
  };
  return new Error(messages[code] || 'Windows could not set up the microphone route.');
}

export async function configureAudioPadRoute() {
  const route = await readAudioPadRoute();
  if (!route.available) throw new Error('Open this page from the VoicePad desktop app to set up the mic.');
  if (!route.cableInstalled) return { ...route, missingDriver: true };
  if (!route.micGuid) throw new Error('Windows did not report a default microphone. Connect one and retry.');

  const setupResult = await window.setupVBCable?.(route.micGuid);
  if (setupResult !== 'ok' && setupResult !== true) throw setupError(setupResult);

  const outputName = await window.getMicInjectionOutputDevice?.();
  const outputs = await window.getOutputs?.() || [];
  if (!outputName || !outputs.some((device) => device.name === outputName)) {
    throw new Error('The shared VB-Audio Cable endpoint could not be found.');
  }

  const settings = await window.getSettings();
  const applied = await window.changeSettings({
    ...settings,
    outputs: [outputName],
    allowMultipleOutputs: false,
    useAsDefaultDevice: false,
    voiceProcessingActive: false,
  });
  if (applied?.outputs?.[0] !== outputName) {
    throw new Error('VoicePad could not select the shared cable for soundboard audio.');
  }

  return readAudioPadRoute();
}

export async function setAudioPadVoiceProcessing(enabled) {
  if (!hasAudioPadBridge()) return true;
  const settings = await window.getSettings();
  const applied = await window.changeSettings({ ...settings, voiceProcessingActive: Boolean(enabled) });
  return applied?.voiceProcessingActive === Boolean(enabled);
}

export async function readAudioPadSoundboards() {
  if (!hasAudioPadBridge()) return [];
  return (await window.getTabs()) || [];
}

export async function setAudioPadSoundboardPitch(semitones) {
  if (!hasAudioPadBridge()) return;
  const settings = await window.getSettings();
  await window.changeSettings({
    ...settings,
    soundboardPitchSemitones: Math.max(-12, Math.min(12, Number(semitones) || 0)),
  });
}

export function parseAudioPadResult(result) {
  if (typeof result !== 'string') return result;
  try {
    return JSON.parse(result);
  } catch {
    return { error: result || 'The AudioPad action failed.' };
  }
}

export { STUDIO_ORIGIN };
