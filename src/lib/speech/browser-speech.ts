export interface BrowserSpeechSupport {
  recognitionSupported: boolean;
  synthesisSupported: boolean;
  secureContext: boolean;
  unsupportedReason: string | null;
}

export interface BrowserCameraSupport {
  cameraSupported: boolean;
  secureContext: boolean;
  unsupportedReason: string | null;
}

export interface BrowserAudioRecorderSupport {
  recorderSupported: boolean;
  secureContext: boolean;
  preferredMimeType: string;
  unsupportedReason: string | null;
}

export interface SpeechSynthesisVoiceLike {
  name: string;
  lang: string;
  default?: boolean;
  localService?: boolean;
}

export interface BrowserSpeechRecognitionAlternative {
  transcript?: string;
}

export interface BrowserSpeechRecognitionResult {
  isFinal: boolean;
  length: number;
  [index: number]: BrowserSpeechRecognitionAlternative | undefined;
}

export interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: BrowserSpeechRecognitionResult | undefined;
  };
}

export interface BrowserSpeechRecognitionErrorEvent {
  error?: string;
  message?: string;
}

export interface BrowserSpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

export type BrowserSpeechRecognitionConstructor = new () => BrowserSpeechRecognitionInstance;

export interface SpeechWindowLike {
  isSecureContext?: boolean;
  SpeechRecognition?: BrowserSpeechRecognitionConstructor;
  webkitSpeechRecognition?: BrowserSpeechRecognitionConstructor;
  speechSynthesis?: {
    speak: (utterance: SpeechSynthesisUtterance) => void;
    cancel: () => void;
    getVoices?: () => SpeechSynthesisVoice[];
  };
  navigator?: {
    mediaDevices?: {
      getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
    };
  };
}

export function getSpeechRecognitionConstructor(
  win?: SpeechWindowLike | null
): BrowserSpeechRecognitionConstructor | null {
  if (!win) return null;
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

/**
 * Safely checks whether browser-native speech recognition and synthesis are available.
 * Never throws in SSR, Firefox, or restricted contexts.
 */
export function detectBrowserSpeechSupport(
  win?: SpeechWindowLike | null
): BrowserSpeechSupport {
  const target =
    win ?? (typeof window !== "undefined" ? (window as unknown as SpeechWindowLike) : null);

  if (!target) {
    return {
      recognitionSupported: false,
      synthesisSupported: false,
      secureContext: false,
      unsupportedReason: "Voice capture is only available in an interactive browser session.",
    };
  }

  const secureContext = target.isSecureContext !== false;
  const ctor = getSpeechRecognitionConstructor(target);
  const recognitionSupported = Boolean(ctor) && secureContext;
  const synthesisSupported = Boolean(target.speechSynthesis && typeof SpeechSynthesisUtterance !== "undefined");

  let unsupportedReason: string | null = null;
  if (!secureContext) {
    unsupportedReason =
      "Browser microphone dictation requires HTTPS or localhost. Use typed input below.";
  } else if (!ctor) {
    unsupportedReason =
      "Speech recognition is unavailable in this browser (supported in Chrome/Edge). Use typed input below.";
  }

  return {
    recognitionSupported,
    synthesisSupported,
    secureContext,
    unsupportedReason,
  };
}

export function detectMediaCameraSupport(
  win?: SpeechWindowLike | null
): BrowserCameraSupport {
  const target =
    win ?? (typeof window !== "undefined" ? (window as unknown as SpeechWindowLike) : null);

  if (!target) {
    return {
      cameraSupported: false,
      secureContext: false,
      unsupportedReason: "Camera preview is only available in an interactive browser session.",
    };
  }

  const secureContext = target.isSecureContext !== false;
  const nav =
    target.navigator ??
    (typeof navigator !== "undefined" ? (navigator as SpeechWindowLike["navigator"]) : undefined);
  const hasGetUserMedia = Boolean(nav?.mediaDevices && typeof nav.mediaDevices.getUserMedia === "function");

  if (!secureContext) {
    return {
      cameraSupported: false,
      secureContext,
      unsupportedReason: "Camera preview requires HTTPS or localhost.",
    };
  }

  if (!hasGetUserMedia) {
    return {
      cameraSupported: false,
      secureContext,
      unsupportedReason: "Camera preview is unavailable in this browser.",
    };
  }

  return {
    cameraSupported: true,
    secureContext,
    unsupportedReason: null,
  };
}

export function selectPreferredAudioMimeType(): string {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return "";
  }
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
  ];
  for (const candidate of candidates) {
    if (MediaRecorder.isTypeSupported(candidate)) {
      return candidate;
    }
  }
  return "";
}

/**
 * Safely checks whether MediaRecorder + microphone audio capture are available
 * as a universal fallback when Chromium Web Speech (`SpeechRecognition`) reports a network error.
 */
export function detectAudioRecorderSupport(
  win?: SpeechWindowLike | null
): BrowserAudioRecorderSupport {
  const target =
    win ?? (typeof window !== "undefined" ? (window as unknown as SpeechWindowLike) : null);

  if (!target) {
    return {
      recorderSupported: false,
      secureContext: false,
      preferredMimeType: "",
      unsupportedReason: "Audio recording is only available in an interactive browser session.",
    };
  }

  const secureContext = target.isSecureContext !== false;
  const nav =
    target.navigator ??
    (typeof navigator !== "undefined" ? (navigator as SpeechWindowLike["navigator"]) : undefined);
  const hasGetUserMedia = Boolean(nav?.mediaDevices && typeof nav.mediaDevices.getUserMedia === "function");
  const hasMediaRecorder = typeof MediaRecorder !== "undefined";

  if (!secureContext) {
    return {
      recorderSupported: false,
      secureContext,
      preferredMimeType: "",
      unsupportedReason: "Microphone recording requires HTTPS or localhost.",
    };
  }

  if (!hasGetUserMedia || !hasMediaRecorder) {
    return {
      recorderSupported: false,
      secureContext,
      preferredMimeType: "",
      unsupportedReason: "Browser microphone audio capture is unavailable.",
    };
  }

  return {
    recorderSupported: true,
    secureContext,
    preferredMimeType: selectPreferredAudioMimeType(),
    unsupportedReason: null,
  };
}

/**
 * Selects the clearest natural English TTS voice available on Chromium/Edge/macOS,
 * avoiding robotic default voices when online/neural voices are installed.
 */
export function selectPreferredVoice<T extends SpeechSynthesisVoiceLike>(voices: readonly T[]): T | null {
  if (!voices || voices.length === 0) return null;

  const english = voices.filter((v) => /^en([-_]|$)/i.test(v.lang));
  const pool = english.length > 0 ? english : voices;

  const scored = pool.map((voice, idx) => {
    let score = 0;
    const name = voice.name.toLowerCase();
    const lang = voice.lang.toLowerCase();
    if (name.includes("natural") || name.includes("online")) score += 50;
    if (name.includes("google us english") || name.includes("google uk english")) score += 40;
    if (name.includes("aria") || name.includes("jenny") || name.includes("guy") || name.includes("samantha") || name.includes("daniel")) {
      score += 30;
    }
    if (lang === "en-us" || lang === "en_us") score += 15;
    else if (lang === "en-in" || lang === "en-gb") score += 10;
    if (!voice.localService) score += 5;
    if (voice.default) score += 2;
    return { voice, score, idx };
  });

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return scored[0]?.voice ?? null;
}

export function mapSpeechRecognitionError(errorCode?: string | null): string {
  switch (errorCode) {
    case "not-allowed":
    case "service-not-allowed":
      return "Microphone permission was denied or blocked. Allow microphone access or type your answer manually.";
    case "no-speech":
      return "No speech detected. Check your microphone input or switch to typing.";
    case "audio-capture":
      return "No active microphone device found. Connect a microphone or type your answer manually.";
    case "network":
      return "Browser speech recognition network error. Your existing text is preserved — continue typing or retry recording.";
    case "aborted":
      return "Recording stopped.";
    default:
      return "Speech recognition interrupted. Your existing transcript is preserved and editable.";
  }
}

/**
 * Cleanly joins newly finalized speech segments onto an existing user answer
 * without overwriting manual edits or inserting duplicate trailing spaces.
 */
export function appendTranscriptSegment(
  existingText: string,
  newFinalSegment: string
): string {
  const cleanedSegment = newFinalSegment.replace(/\s+/g, " ").trim();
  if (!cleanedSegment) return existingText;

  if (!existingText || existingText.trim().length === 0) {
    return cleanedSegment;
  }

  const needsSeparator = !/[\s\n]$/.test(existingText);
  return `${existingText}${needsSeparator ? " " : ""}${cleanedSegment}`;
}

export interface SpeechTranscriptProcessor {
  processResultEvent: (
    event: BrowserSpeechRecognitionEvent,
    nowMs?: number
  ) => {
    finalSegment: string;
    interimText: string;
  };
  reset: () => void;
}

/**
 * Deduplicates finalized SpeechRecognition results across repeated resultIndex firings
 * and rapid duplicate final-result echoes seen in Chromium/Android Web Speech implementations.
 */
export function createSpeechTranscriptProcessor(): SpeechTranscriptProcessor {
  const committedIndices = new Set<number>();
  let lastFinalNormalized = "";
  let lastFinalAtMs = 0;

  return {
    processResultEvent(event, nowMs = Date.now()) {
      const startIndex = Math.max(0, Number(event.resultIndex) || 0);
      const length = Math.max(0, Number(event.results?.length) || 0);
      const finalParts: string[] = [];
      const interimParts: string[] = [];

      for (let i = startIndex; i < length; i += 1) {
        const res = event.results[i];
        const rawText = res?.[0]?.transcript ?? "";
        const normalized = rawText.replace(/\s+/g, " ").trim();
        if (!normalized) continue;

        if (res?.isFinal) {
          if (committedIndices.has(i)) continue;
          committedIndices.add(i);

          const isRapidDuplicateEcho =
            normalized.toLowerCase() === lastFinalNormalized &&
            nowMs - lastFinalAtMs < 600;
          if (!isRapidDuplicateEcho) {
            finalParts.push(normalized);
            lastFinalNormalized = normalized.toLowerCase();
            lastFinalAtMs = nowMs;
          }
        } else if (!committedIndices.has(i)) {
          interimParts.push(normalized);
        }
      }

      return {
        finalSegment: finalParts.join(" ").trim(),
        interimText: interimParts.join(" ").trim(),
      };
    },
    reset() {
      committedIndices.clear();
      lastFinalNormalized = "";
      lastFinalAtMs = 0;
    },
  };
}
