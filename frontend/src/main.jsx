import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

// The native AudioPad host calls these functions for its tray labels and
// soundboard events. OpenVoiceChanger remains the visible UI, while this
// lightweight bridge lets it receive those native events without loading the
// old AudioPad page.
window.getTranslation ??= (key) => ({
  'settings.title': 'Settings',
  'settings.tabHotkeysOnly': 'Tab hotkeys only',
  'settings.muteDuringPlayback': 'Mute microphone during playback',
  'tray.show': 'Show',
  'tray.hide': 'Hide',
  'tray.exit': 'Exit',
}[key] || key);
window.onSoundPlayed ??= (sound) => window.dispatchEvent(
  new CustomEvent('voicepad:sound-played', { detail: sound })
);
window.updateSound ??= (sound) => window.dispatchEvent(
  new CustomEvent('voicepad:sound-progress', { detail: sound })
);
window.finishSound ??= (sound) => window.dispatchEvent(
  new CustomEvent('voicepad:sound-finished', { detail: sound })
);
window.hotkeyReceived ??= (sequence, keys) => window.dispatchEvent(
  new CustomEvent('voicepad:hotkey', { detail: { sequence, keys } })
);

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
