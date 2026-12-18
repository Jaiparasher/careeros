"use client";

import * as React from "react";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Layers,
  MessageSquareText,
  Mic,
  MicOff,
  Pause,
  Play,
  RotateCcw,
  Save,
  Sparkles,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { ButtonLoader } from "@/components/ui/loading";
import {
  parseScore,
  type MockInterviewQuestion,
  type MockInterviewSession,
} from "@/features/interview/interview-types";
import {
  finishInterviewAction,
  retryEvaluationAction,
  saveDraftAnswerAction,
  submitAnswerAction,
  submitFollowUpAnswerAction,
  transcribeInterviewAudioAction,
} from "@/features/interview/mock-actions";
import { getArticulationFramework } from "@/features/interview/articulation-framework";
import { RUBRIC_DIMENSIONS } from "@/features/interview/practice-analytics";
import {
  appendTranscriptSegment,
  createSpeechTranscriptProcessor,
  detectAudioRecorderSupport,
  detectBrowserSpeechSupport,
  detectMediaCameraSupport,
  getSpeechRecognitionConstructor,
  mapSpeechRecognitionError,
  selectPreferredVoice,
  type BrowserAudioRecorderSupport,
  type BrowserCameraSupport,
  type BrowserSpeechRecognitionInstance,
  type BrowserSpeechSupport,
  type SpeechSynthesisVoiceLike,
  type SpeechTranscriptProcessor,
} from "@/lib/speech/browser-speech";

interface Props {
  session: MockInterviewSession;
}

interface ParsedFollowUpDrill {
  probe: string;
  response: string;
  coachLine: string;
}

function formatTimer(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function parsePersistedFollowUpDrill(depthAssessment?: string | null): ParsedFollowUpDrill | null {
  if (!depthAssessment || !depthAssessment.includes("[Follow-Up Drill]")) {
    return null;
  }
  const idx = depthAssessment.indexOf("[Follow-Up Drill]");
  const block = depthAssessment.slice(idx);
  const lines = block.split("\n").map((l) => l.trim());
  const probe = lines.find((l) => l.startsWith("Probe:"))?.replace(/^Probe:\s*/, "") ?? "";
  const response = lines.find((l) => l.startsWith("Response:"))?.replace(/^Response:\s*/, "") ?? "";
  const coachLine = lines.find((l) => l.startsWith("Coach")) ?? "";
  if (!probe && !response && !coachLine) return null;
  return { probe, response, coachLine };
}

export function InterviewWorkspace({ session: initialSession }: Props) {
  const router = useRouter();
  const [session, setSession] = useState<MockInterviewSession>(initialSession);
  const [isPending, startTransition] = useTransition();
  const [pendingActionLabel, setPendingActionLabel] = useState<string>("Processing with interviewer AI...");
  const [activeError, setActiveError] = useState<string | null>(null);
  const [draftStatusMsg, setDraftStatusMsg] = useState<string | null>(null);
  const actionLockRef = useRef(false);

  const questions = session.questions || [];
  const totalCount = questions.length;

  const firstUnansweredIdx = questions.findIndex(
    (q) =>
      !q.evaluation_status ||
      q.evaluation_status === "pending" ||
      q.evaluation_status === "evaluating" ||
      q.evaluation_status === "failed"
  );

  const [currentIndex, setCurrentIndex] = useState<number>(
    firstUnansweredIdx !== -1 ? firstUnansweredIdx : Math.max(0, totalCount - 1)
  );

  const currentQuestion: MockInterviewQuestion | undefined = questions[currentIndex];

  const [draftsByQuestionId, setDraftsByQuestionId] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const q of initialSession.questions || []) {
      initial[q.id] =
        q.user_answer && q.user_answer !== "[Skipped by candidate]" ? q.user_answer : "";
    }
    return initial;
  });

  const [followUpDraftsByQuestionId, setFollowUpDraftsByQuestionId] = useState<
    Record<string, string>
  >({});

  const answerText = currentQuestion
    ? (draftsByQuestionId[currentQuestion.id] ??
      (currentQuestion.user_answer && currentQuestion.user_answer !== "[Skipped by candidate]"
        ? currentQuestion.user_answer
        : ""))
    : "";

  const followUpAnswerText = currentQuestion
    ? (followUpDraftsByQuestionId[currentQuestion.id] ?? "")
    : "";

  const updateCurrentDraft = (nextOrFn: string | ((prev: string) => string)) => {
    if (!currentQuestion) return;
    const qId = currentQuestion.id;
    setDraftsByQuestionId((prevMap) => {
      const prevVal =
        prevMap[qId] ??
        (currentQuestion.user_answer && currentQuestion.user_answer !== "[Skipped by candidate]"
          ? currentQuestion.user_answer
          : "");
      const nextVal = typeof nextOrFn === "function" ? nextOrFn(prevVal) : nextOrFn;
      return { ...prevMap, [qId]: nextVal };
    });
  };

  const updateCurrentFollowUpDraft = (nextOrFn: string | ((prev: string) => string)) => {
    if (!currentQuestion) return;
    const qId = currentQuestion.id;
    setFollowUpDraftsByQuestionId((prevMap) => {
      const prevVal = prevMap[qId] ?? "";
      const nextVal = typeof nextOrFn === "function" ? nextOrFn(prevVal) : nextOrFn;
      return { ...prevMap, [qId]: nextVal };
    });
  };

  // Timer & Pause/Resume
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [isPaused, setIsPaused] = useState<boolean>(false);

  // Collapsed optional structure guide & post-answer rubric peek (uncluttered call focus)
  const [showFramework, setShowFramework] = useState<boolean>(false);
  const [prepNotes, setPrepNotes] = useState<string>("");
  const [showInlineRubric, setShowInlineRubric] = useState<boolean>(false);
  const [showIdealAnswer, setShowIdealAnswer] = useState<boolean>(false);

  // Browser Speech + Optional Camera studio state (client-detected after mount)
  const [speechSupport, setSpeechSupport] = useState<BrowserSpeechSupport>({
    recognitionSupported: false,
    synthesisSupported: false,
    secureContext: true,
    unsupportedReason: null,
  });
  const [recorderSupport, setRecorderSupport] = useState<BrowserAudioRecorderSupport>({
    recorderSupported: false,
    secureContext: true,
    preferredMimeType: "",
    unsupportedReason: null,
  });
  const [voiceCaptureMode, setVoiceCaptureMode] = useState<"live_speech" | "audio_clip">(
    "live_speech"
  );
  const [cameraSupport, setCameraSupport] = useState<BrowserCameraSupport>({
    cameraSupported: false,
    secureContext: true,
    unsupportedReason: null,
  });
  const [autoSpeak, setAutoSpeak] = useState<boolean>(true);
  const [isListening, setIsListening] = useState<boolean>(false);
  const [interimTranscript, setInterimTranscript] = useState<string>("");
  const [speechError, setSpeechError] = useState<string | null>(null);
  const [isSpeakingAudio, setIsSpeakingAudio] = useState<boolean>(false);

  const [isRecordingClip, setIsRecordingClip] = useState<boolean>(false);
  const [clipDurationSeconds, setClipDurationSeconds] = useState<number>(0);
  const [isTranscribingClip, setIsTranscribingClip] = useState<boolean>(false);
  const [recordedClip, setRecordedClip] = useState<{
    base64: string;
    mimeType: string;
    objectUrl: string;
    target: "main" | "followup";
  } | null>(null);

  const [cameraEnabled, setCameraEnabled] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const recognitionRef = useRef<BrowserSpeechRecognitionInstance | null>(null);
  const dictationTargetRef = useRef<"main" | "followup">("main");
  const transcriptProcessorRef = useRef<SpeechTranscriptProcessor>(
    createSpeechTranscriptProcessor()
  );
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const clipDiscardOnStopRef = useRef<boolean>(false);
  const recordedClipUrlRef = useRef<string | null>(null);
  const clipTargetRef = useRef<"main" | "followup">("main");

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const lastAutoSpokenKeyRef = useRef<string>("");

  useEffect(() => {
    const speech = detectBrowserSpeechSupport();
    const recorder = detectAudioRecorderSupport();
    setSpeechSupport(speech);
    setRecorderSupport(recorder);
    setCameraSupport(detectMediaCameraSupport());
    if (!speech.recognitionSupported && recorder.recorderSupported) {
      setVoiceCaptureMode("audio_clip");
    }
  }, []);

  useEffect(() => {
    if (!isRecordingClip) return;
    const handle = window.setInterval(() => {
      setClipDurationSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(handle);
  }, [isRecordingClip]);

  useEffect(() => {
    if (isPaused) return;
    const handle = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(handle);
  }, [isPaused]);

  const stopVoiceRecognition = useCallback(() => {
    if (recognitionRef.current) {
      const active = recognitionRef.current;
      recognitionRef.current = null;
      active.onresult = null;
      active.onerror = null;
      active.onend = null;
      try {
        active.stop();
      } catch {
        try {
          active.abort();
        } catch {
          // Ignore teardown errors
        }
      }
    }
    transcriptProcessorRef.current.reset();
    setIsListening(false);
    setInterimTranscript("");
  }, []);

  const clearRecordedClip = useCallback(() => {
    if (recordedClipUrlRef.current && typeof URL !== "undefined") {
      URL.revokeObjectURL(recordedClipUrlRef.current);
      recordedClipUrlRef.current = null;
    }
    setRecordedClip(null);
  }, []);

  const stopAudioClipRecording = useCallback((discard = false) => {
    clipDiscardOnStopRef.current = discard;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // Ignore stop errors during teardown
      }
    } else if (audioStreamRef.current) {
      audioStreamRef.current.getTracks().forEach((track) => track.stop());
      audioStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
    setIsRecordingClip(false);
  }, []);

  const stopSpeakingAudio = useCallback(() => {
    if (typeof window !== "undefined" && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    setIsSpeakingAudio(false);
  }, []);

  const stopCameraPreview = useCallback(() => {
    if (cameraStreamRef.current) {
      cameraStreamRef.current.getTracks().forEach((track) => track.stop());
      cameraStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraEnabled(false);
  }, []);

  const speakText = useCallback(
    (textToSpeak: string) => {
      if (!speechSupport.synthesisSupported || typeof window === "undefined" || !textToSpeak.trim()) {
        return;
      }
      try {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(textToSpeak);
        const voices =
          typeof window.speechSynthesis.getVoices === "function"
            ? window.speechSynthesis.getVoices()
            : [];
        const preferred = selectPreferredVoice(
          voices as unknown as SpeechSynthesisVoiceLike[]
        );
        if (preferred) {
          utterance.voice = preferred as unknown as SpeechSynthesisVoice;
        }
        utterance.rate = 1.0;
        utterance.onend = () => setIsSpeakingAudio(false);
        utterance.onerror = () => setIsSpeakingAudio(false);
        setIsSpeakingAudio(true);
        window.speechSynthesis.speak(utterance);
      } catch {
        setIsSpeakingAudio(false);
      }
    },
    [speechSupport.synthesisSupported]
  );

  // Sync camera MediaStream onto video element whenever camera state changes
  useEffect(() => {
    if (cameraEnabled && videoRef.current && cameraStreamRef.current) {
      videoRef.current.srcObject = cameraStreamRef.current;
    }
  }, [cameraEnabled]);

  // Stop voice capture & reset temporary notices when moving to another question
  const currentQuestionId = currentQuestion?.id;
  useEffect(() => {
    stopVoiceRecognition();
    stopAudioClipRecording(true);
    clearRecordedClip();
    stopSpeakingAudio();
    setDraftStatusMsg(null);
    setSpeechError(null);
    setShowInlineRubric(false);
    setShowIdealAnswer(false);
  }, [
    clearRecordedClip,
    currentQuestionId,
    stopAudioClipRecording,
    stopSpeakingAudio,
    stopVoiceRecognition,
  ]);

  // Clean up mic, speaker, and camera tracks on unmount
  useEffect(() => {
    return () => {
      stopVoiceRecognition();
      stopAudioClipRecording(true);
      clearRecordedClip();
      stopSpeakingAudio();
      stopCameraPreview();
    };
  }, [
    clearRecordedClip,
    stopAudioClipRecording,
    stopCameraPreview,
    stopSpeakingAudio,
    stopVoiceRecognition,
  ]);

  const isEvaluated = currentQuestion?.evaluation_status === "evaluated";
  const isSkipped =
    currentQuestion?.evaluation_status === "skipped" ||
    currentQuestion?.user_answer === "[Skipped by candidate]";
  const isFailed = currentQuestion?.evaluation_status === "failed";
  const isAnswered = Boolean(isEvaluated || isSkipped);
  const isLastQuestion = currentIndex === totalCount - 1;

  const followUps: string[] = useMemo(() => {
    if (!currentQuestion) return [];
    if (
      Array.isArray(currentQuestion.follow_up_questions_json) &&
      currentQuestion.follow_up_questions_json.length > 0
    ) {
      return currentQuestion.follow_up_questions_json;
    }
    return currentQuestion.follow_up_question ? [currentQuestion.follow_up_question] : [];
  }, [currentQuestion]);

  const primaryFollowUp = followUps[0] ?? null;
  const persistedFollowUp = useMemo(
    () => parsePersistedFollowUpDrill(currentQuestion?.depth_assessment),
    [currentQuestion?.depth_assessment]
  );
  const inFollowUpStage = Boolean(isEvaluated && primaryFollowUp && !persistedFollowUp);

  // Auto-read aloud questions & follow-up probes once TTS is supported and enabled
  useEffect(() => {
    if (!currentQuestion || !autoSpeak || !speechSupport.synthesisSupported) return;

    if (!isAnswered) {
      const key = `q:${currentQuestion.id}`;
      if (lastAutoSpokenKeyRef.current !== key) {
        lastAutoSpokenKeyRef.current = key;
        speakText(currentQuestion.question_text);
      }
      return;
    }

    if (inFollowUpStage && primaryFollowUp) {
      const key = `f:${currentQuestion.id}:${primaryFollowUp}`;
      if (lastAutoSpokenKeyRef.current !== key) {
        lastAutoSpokenKeyRef.current = key;
        speakText(`Follow-up question: ${primaryFollowUp}`);
      }
    }
  }, [
    autoSpeak,
    currentQuestion,
    inFollowUpStage,
    isAnswered,
    primaryFollowUp,
    speakText,
    speechSupport.synthesisSupported,
  ]);

  const framework = useMemo(() => {
    if (!currentQuestion) return null;
    return getArticulationFramework({
      questionType: currentQuestion.question_type,
      skillName: currentQuestion.skill_name,
      topic: currentQuestion.topic,
      questionText: currentQuestion.question_text,
    });
  }, [currentQuestion]);

  if (!currentQuestion) {
    return (
      <div className="p-8 text-center text-neutral-400">
        No questions loaded for this session.
      </div>
    );
  }

  const answeredCount = questions.filter(
    (q) => q.evaluation_status === "evaluated" || q.evaluation_status === "skipped"
  ).length;
  const progressPercentage = totalCount > 0 ? Math.round((answeredCount / totalCount) * 100) : 0;

  async function toggleCameraPreview() {
    setCameraError(null);
    if (cameraEnabled) {
      stopCameraPreview();
      return;
    }
    if (!cameraSupport.cameraSupported || !navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        cameraSupport.unsupportedReason || "Camera preview is unavailable in this browser."
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user" },
        audio: false,
      });
      cameraStreamRef.current = stream;
      setCameraEnabled(true);
    } catch {
      setCameraError(
        "Camera access was denied or unavailable. Continuing in voice-only studio mode."
      );
      setCameraEnabled(false);
    }
  }

  function toggleVoiceRecording(target: "main" | "followup") {
    if (isListening) {
      stopVoiceRecognition();
      return;
    }

    stopSpeakingAudio();
    setSpeechError(null);
    setDraftStatusMsg(null);
    dictationTargetRef.current = target;

    const RecognitionCtor = getSpeechRecognitionConstructor(
      typeof window !== "undefined"
        ? (window as unknown as Parameters<typeof getSpeechRecognitionConstructor>[0])
        : null
    );

    if (!RecognitionCtor || !speechSupport.recognitionSupported) {
      setSpeechError(
        speechSupport.unsupportedReason ||
        "Browser speech recognition is unavailable. Type your response below."
      );
      return;
    }

    try {
      const recognition = new RecognitionCtor();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = "en-US";
      transcriptProcessorRef.current.reset();

      recognition.onresult = (event) => {
        const { finalSegment, interimText } =
          transcriptProcessorRef.current.processResultEvent(event);

        if (finalSegment) {
          if (dictationTargetRef.current === "followup") {
            updateCurrentFollowUpDraft((prev) => appendTranscriptSegment(prev, finalSegment));
          } else {
            updateCurrentDraft((prev) => appendTranscriptSegment(prev, finalSegment));
          }
        }
        setInterimTranscript(interimText);
      };

      recognition.onerror = (event) => {
        if (event?.error === "network" && recorderSupport.recorderSupported) {
          setVoiceCaptureMode("audio_clip");
          setSpeechError(
            "Live browser dictation is blocked on this browser/network (Web Speech error). Switched to Audio Clip Recorder below — click Record Voice Clip, then Stop & Transcribe."
          );
        } else {
          setSpeechError(mapSpeechRecognitionError(event?.error));
        }
        transcriptProcessorRef.current.reset();
        setIsListening(false);
        setInterimTranscript("");
        recognitionRef.current = null;
      };

      recognition.onend = () => {
        transcriptProcessorRef.current.reset();
        setIsListening(false);
        setInterimTranscript("");
        recognitionRef.current = null;
      };

      recognitionRef.current = recognition;
      setIsPaused(false);
      recognition.start();
      setIsListening(true);
    } catch {
      setSpeechError("Could not start microphone dictation. Continue typing manually.");
      setIsListening(false);
    }
  }

  async function transcribeAudioClipPayload(
    clip: { base64: string; mimeType: string; target: "main" | "followup" }
  ) {
    if (!currentQuestion) return;
    setIsTranscribingClip(true);
    setSpeechError(null);
    try {
      const res = await transcribeInterviewAudioAction({
        sessionId: session.id,
        questionId: currentQuestion.id,
        audioBase64: clip.base64,
        mimeType: clip.mimeType,
      });

      if (!res.success || !res.transcript) {
        setSpeechError(
          res.error || "Could not transcribe audio clip. Replay or retry recording below."
        );
        return;
      }

      if (clip.target === "followup") {
        updateCurrentFollowUpDraft((prev) => appendTranscriptSegment(prev, res.transcript!));
      } else {
        updateCurrentDraft((prev) => appendTranscriptSegment(prev, res.transcript!));
      }
      setDraftStatusMsg("Spoken clip transcribed into your editable answer.");
    } catch {
      setSpeechError("Transcription failed. Your previous text is preserved.");
    } finally {
      setIsTranscribingClip(false);
    }
  }

  async function toggleAudioClipRecording(target: "main" | "followup") {
    if (isRecordingClip) {
      stopAudioClipRecording(false);
      return;
    }

    stopSpeakingAudio();
    stopVoiceRecognition();
    clearRecordedClip();
    setSpeechError(null);
    setDraftStatusMsg(null);
    clipTargetRef.current = target;

    if (!recorderSupport.recorderSupported || !navigator.mediaDevices?.getUserMedia) {
      setSpeechError(
        recorderSupport.unsupportedReason ||
        "Browser microphone capture is unavailable. Type your answer below."
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      audioStreamRef.current = stream;
      audioChunksRef.current = [];
      clipDiscardOnStopRef.current = false;

      const mimeType = recorderSupport.preferredMimeType;
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        if (audioStreamRef.current) {
          audioStreamRef.current.getTracks().forEach((track) => track.stop());
          audioStreamRef.current = null;
        }
        setIsRecordingClip(false);

        if (clipDiscardOnStopRef.current) {
          audioChunksRef.current = [];
          return;
        }

        const effectiveMime = recorder.mimeType || mimeType || "audio/webm";
        const blob = new Blob(audioChunksRef.current, { type: effectiveMime });
        audioChunksRef.current = [];

        if (blob.size < 256) {
          setSpeechError("Recorded clip was too short or silent. Speak clearly and try again.");
          return;
        }

        const objectUrl = URL.createObjectURL(blob);
        recordedClipUrlRef.current = objectUrl;

        const reader = new FileReader();
        reader.onloadend = () => {
          const resultStr = typeof reader.result === "string" ? reader.result : "";
          const base64 = resultStr.includes(",") ? resultStr.split(",")[1] ?? "" : resultStr;
          if (!base64) {
            setSpeechError("Could not encode recorded audio clip.");
            return;
          }
          const clipObj = {
            base64,
            mimeType: effectiveMime,
            objectUrl,
            target: clipTargetRef.current,
          };
          setRecordedClip(clipObj);
          void transcribeAudioClipPayload(clipObj);
        };
        reader.readAsDataURL(blob);
      };

      mediaRecorderRef.current = recorder;
      setClipDurationSeconds(0);
      setIsPaused(false);
      recorder.start();
      setIsRecordingClip(true);
    } catch {
      if (audioStreamRef.current) {
        audioStreamRef.current.getTracks().forEach((track) => track.stop());
        audioStreamRef.current = null;
      }
      setSpeechError(
        "Microphone permission was denied or no audio device was found. Type your answer below."
      );
      setIsRecordingClip(false);
    }
  }

  function handleToggleListenQuestion(text: string) {
    if (isSpeakingAudio) {
      stopSpeakingAudio();
    } else {
      speakText(text);
    }
  }

  function handleInsertFrameworkOutline() {
    if (!framework) return;
    const outline = framework.steps
      .map((s) => `${s.stepNumber}. ${s.title}:\n- `)
      .join("\n\n");
    updateCurrentDraft((prev) =>
      prev.trim().length > 0 ? `${prev.trimEnd()}\n\n${outline}` : outline
    );
  }

  function stopAllVoiceActivity() {
    stopVoiceRecognition();
    stopAudioClipRecording(true);
    stopSpeakingAudio();
  }

  function handlePauseAndSaveDraft(returnToSetup = false) {
    if (!currentQuestion || actionLockRef.current) return;
    actionLockRef.current = true;
    stopAllVoiceActivity();
    setIsPaused(true);
    setActiveError(null);
    setDraftStatusMsg(null);
    setPendingActionLabel(returnToSetup ? "Saving draft & exiting call..." : "Saving draft...");

    startTransition(async () => {
      try {
        const res = await saveDraftAnswerAction({
          sessionId: session.id,
          questionId: currentQuestion.id,
          answer: answerText,
        });

        if (!res.success) {
          setActiveError(res.error || "Failed to save draft answer.");
          return;
        }

        if (res.question) {
          setSession((prev) => ({
            ...prev,
            questions: (prev.questions ?? []).map((q) =>
              q.id === res.question!.id ? { ...q, user_answer: res.question!.user_answer } : q
            ),
          }));
        }

        if (returnToSetup) {
          router.push("/interview");
        } else {
          setDraftStatusMsg("Draft saved & call paused (no AI tokens used).");
        }
      } catch (err: unknown) {
        setActiveError(err instanceof Error ? err.message : "Failed to save draft answer.");
      } finally {
        actionLockRef.current = false;
      }
    });
  }

  function handleSubmitAnswer(skip = false) {
    if (!currentQuestion || actionLockRef.current) return;
    stopAllVoiceActivity();
    clearRecordedClip();

    if (!skip && isFailed) {
      handleRetry();
      return;
    }

    if (!skip && (!answerText || answerText.trim().length === 0)) {
      setActiveError("Speak or type your explanation before submitting, or click Skip Question.");
      return;
    }

    actionLockRef.current = true;
    setActiveError(null);
    setDraftStatusMsg(null);
    setPendingActionLabel(skip ? "Skipping question..." : "Evaluating your answer...");
    startTransition(async () => {
      try {
        // Defer auto-finalizing when evaluating so the candidate can complete the spoken Follow-Up probe
        // even on 1-question drills or the last question of a loop.
        const res = await submitAnswerAction({
          sessionId: session.id,
          questionId: currentQuestion.id,
          answer: answerText,
          skip,
          deferFinalize: !skip,
        });

        if (!res.success) {
          if (res.evaluationStatus === "failed") {
            setSession((prev) => ({
              ...prev,
              questions: (prev.questions ?? []).map((q) =>
                q.id === currentQuestion.id
                  ? {
                      ...q,
                      evaluation_status: "failed",
                      user_answer: answerText.trim() || q.user_answer,
                    }
                  : q
              ),
            }));
          }
          setActiveError(res.error || "Failed to evaluate answer.");
          return;
        }

        if (res.session) {
          setSession((prev) => ({
            ...res.session!,
            questions: (res.session!.questions ?? []).map((nq) => {
              const old = (prev.questions ?? []).find((oq) => oq.id === nq.id);
              return {
                ...nq,
                question_type: nq.question_type ?? old?.question_type ?? null,
              };
            }),
          }));
          if (skip) {
            if (res.session.status === "completed") {
              router.refresh();
            } else if (currentIndex < totalCount - 1) {
              setCurrentIndex((prev) => prev + 1);
            }
          }
        }
      } catch (err: unknown) {
        setActiveError(err instanceof Error ? err.message : "Failed to evaluate answer.");
      } finally {
        actionLockRef.current = false;
      }
    });
  }

  function handleSubmitFollowUp() {
    if (!currentQuestion || !primaryFollowUp || actionLockRef.current) return;
    stopAllVoiceActivity();
    clearRecordedClip();

    if (!followUpAnswerText.trim()) {
      setActiveError("Speak or type your follow-up response, or skip directly to the next question.");
      return;
    }

    actionLockRef.current = true;
    setActiveError(null);
    setPendingActionLabel("Checking follow-up response...");
    startTransition(async () => {
      try {
        const res = await submitFollowUpAnswerAction({
          sessionId: session.id,
          questionId: currentQuestion.id,
          followUpQuestion: primaryFollowUp,
          followUpAnswer: followUpAnswerText,
          finalizeAfter: false,
        });

        if (!res.success) {
          setActiveError(res.error || "Failed to evaluate follow-up answer.");
          return;
        }

        if (res.session) {
          setSession((prev) => ({
            ...res.session!,
            questions: (res.session!.questions ?? []).map((nq) => {
              const old = (prev.questions ?? []).find((oq) => oq.id === nq.id);
              return {
                ...nq,
                question_type: nq.question_type ?? old?.question_type ?? null,
              };
            }),
          }));
        }

        if (autoSpeak && res.followUpCoaching?.coachFeedback) {
          speakText(res.followUpCoaching.coachFeedback);
        }
      } catch (err: unknown) {
        setActiveError(err instanceof Error ? err.message : "Failed to evaluate follow-up answer.");
      } finally {
        actionLockRef.current = false;
      }
    });
  }

  function handleRetry() {
    if (!currentQuestion || actionLockRef.current) return;
    actionLockRef.current = true;
    setActiveError(null);
    setPendingActionLabel("Retrying evaluation...");
    startTransition(async () => {
      try {
        const res = await retryEvaluationAction({
          sessionId: session.id,
          questionId: currentQuestion.id,
        });

        if (!res.success) {
          setActiveError(res.error || "Retry failed.");
        } else if (res.session) {
          setSession((prev) => ({
            ...res.session!,
            questions: (res.session!.questions ?? []).map((nq) => {
              const old = (prev.questions ?? []).find((oq) => oq.id === nq.id);
              return {
                ...nq,
                question_type: nq.question_type ?? old?.question_type ?? null,
              };
            }),
          }));
        }
      } catch (err: unknown) {
        setActiveError(err instanceof Error ? err.message : "Retry failed.");
      } finally {
        actionLockRef.current = false;
      }
    });
  }

  function handleEndInterview() {
    if (actionLockRef.current) return;
    stopAllVoiceActivity();
    clearRecordedClip();
    if (
      confirm(
        "Finish this interview call now and generate your final scorecard?"
      )
    ) {
      actionLockRef.current = true;
      setActiveError(null);
      setPendingActionLabel("Finishing interview & generating scorecard...");
      startTransition(async () => {
        try {
          const res = await finishInterviewAction(session.id);
          if (res.success) {
            stopCameraPreview();
            router.refresh();
          } else {
            setActiveError(res.error || "Failed to finish interview.");
          }
        } catch (err: unknown) {
          setActiveError(err instanceof Error ? err.message : "Failed to finish interview.");
        } finally {
          actionLockRef.current = false;
        }
      });
    }
  }

  function goToNext() {
    if (actionLockRef.current) return;
    stopAllVoiceActivity();
    clearRecordedClip();
    if (currentIndex < totalCount - 1) {
      setCurrentIndex((prev) => prev + 1);
    } else {
      actionLockRef.current = true;
      setActiveError(null);
      setPendingActionLabel("Completing interview session...");
      startTransition(async () => {
        try {
          const res = await finishInterviewAction(session.id);
          if (res.success) {
            stopCameraPreview();
            router.refresh();
          } else {
            setActiveError(res.error || "Failed to finish interview.");
          }
        } catch (err: unknown) {
          setActiveError(err instanceof Error ? err.message : "Failed to finish interview.");
        } finally {
          actionLockRef.current = false;
        }
      });
    }
  }

  function renderScorePill(rawScore: number | string | null | undefined) {
    const score = parseScore(rawScore);
    if (score === null) return null;
    const rounded = Number(score.toFixed(1));
    const color =
      rounded >= 7.5
        ? "bg-emerald-600/20 text-emerald-300 border-emerald-700/60"
        : rounded >= 5.0
          ? "bg-amber-600/20 text-amber-300 border-amber-700/60"
          : "bg-rose-600/20 text-rose-300 border-rose-700/60";
    return (
      <Badge variant="outline" className={`font-mono text-xs px-2.5 py-0.5 ${color}`}>
        {rounded} / 10
      </Badge>
    );
  }

  return (
    <div className="space-y-5 max-w-6xl mx-auto">
      {/* Call Studio Top Controls */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-neutral-800">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold uppercase tracking-wider text-indigo-400">
              <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
              {session.category || "Technical Interview"}
            </span>
            <span className="text-neutral-700">•</span>
            <span className="text-neutral-400 capitalize">{session.difficulty}</span>
            <span className="text-neutral-700">•</span>
            <span
              className="font-mono text-neutral-300"
              aria-label="Practice elapsed timer"
              aria-live="off"
            >
              {formatTimer(elapsedSeconds)} {isPaused ? "(Paused)" : ""}
            </span>
          </div>
          <h1 className="text-lg sm:text-xl font-bold text-neutral-100 mt-0.5">
            Question {currentIndex + 1} of {totalCount}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {speechSupport.synthesisSupported && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                if (autoSpeak) stopSpeakingAudio();
                setAutoSpeak((v) => !v);
              }}
              className={`h-7 px-2.5 text-xs border-neutral-700 cursor-pointer ${autoSpeak
                  ? "bg-indigo-950/60 text-indigo-300 border-indigo-700/70"
                  : "bg-neutral-900 text-neutral-400"
                }`}
            >
              {autoSpeak ? (
                <>
                  <Volume2 className="w-3.5 h-3.5 mr-1" /> Auto-Voice: On
                </>
              ) : (
                <>
                  <VolumeX className="w-3.5 h-3.5 mr-1" /> Auto-Voice: Off
                </>
              )}
            </Button>
          )}

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setIsPaused((p) => !p)}
            className="h-7 px-2.5 text-xs border-neutral-700 bg-neutral-900 text-neutral-300 hover:bg-neutral-800 cursor-pointer"
          >
            {isPaused ? (
              <>
                <Play className="w-3 h-3 mr-1" /> Resume
              </>
            ) : (
              <>
                <Pause className="w-3 h-3 mr-1" /> Pause
              </>
            )}
          </Button>

          {/* Step Navigation Pills */}
          <div className="flex flex-wrap items-center gap-1">
            {questions.map((q, idx) => {
              const qDone = q.evaluation_status === "evaluated";
              const qSkip =
                q.evaluation_status === "skipped" ||
                q.user_answer === "[Skipped by candidate]";
              const isCurrent = idx === currentIndex;
              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => setCurrentIndex(idx)}
                  aria-label={`Go to Question ${idx + 1}`}
                  aria-current={isCurrent ? "step" : undefined}
                  className={`w-7 h-7 rounded-md text-xs font-medium transition-colors cursor-pointer ${isCurrent
                      ? "ring-2 ring-indigo-500 font-bold bg-indigo-950 text-indigo-200"
                      : qDone
                        ? "bg-emerald-950/70 text-emerald-300 border border-emerald-800/60"
                        : qSkip
                          ? "bg-neutral-800 text-neutral-400"
                          : "bg-neutral-900 text-neutral-400 hover:bg-neutral-800"
                    }`}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleEndInterview}
            disabled={isPending}
            className="text-xs text-neutral-400 hover:text-rose-400 hover:bg-neutral-900 h-7 px-2 cursor-pointer"
          >
            Finish Session
          </Button>
        </div>
      </div>

      {/* Session Progress Bar */}
      <div
        role="progressbar"
        aria-label="Session completion progress"
        aria-valuenow={progressPercentage}
        aria-valuemin={0}
        aria-valuemax={100}
        className="w-full bg-neutral-800 h-1.5 rounded-full overflow-hidden"
      >
        <div
          className="bg-indigo-500 h-full transition-all duration-300"
          style={{ width: `${progressPercentage}%` }}
        />
      </div>

      {/* Alerts */}
      {activeError && (
        <div
          role="alert"
          className="p-3 text-xs text-rose-200 bg-rose-950/50 border border-rose-800 rounded-lg flex items-center justify-between gap-2"
        >
          <span>{activeError}</span>
          {isFailed && (
            <Button
              size="sm"
              variant="outline"
              onClick={handleRetry}
              disabled={isPending}
              className="text-xs border-rose-700 text-rose-100 hover:bg-rose-900"
            >
              <RotateCcw className="w-3.5 h-3.5 mr-1" /> Retry Evaluation
            </Button>
          )}
        </div>
      )}

      {draftStatusMsg && (
        <div
          role="status"
          className="p-2.5 text-xs text-emerald-200 bg-emerald-950/40 border border-emerald-800/70 rounded-lg flex items-center justify-between gap-2"
        >
          <span>{draftStatusMsg}</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => router.push("/interview")}
            className="h-6 text-xs text-emerald-300 hover:text-emerald-200 hover:bg-emerald-900/40"
          >
            Exit to Setup →
          </Button>
        </div>
      )}

      {/* Split-Screen Call Studio */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* LEFT PANE: AI Interviewer & Active Prompt / Follow-Up Probe */}
        <div className="lg:col-span-7 space-y-4">
          <Card className="border-neutral-800 bg-neutral-900/80 shadow-sm">
            <CardHeader className="pb-3 border-b border-neutral-800/80">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div
                    className={`h-9 w-9 rounded-full flex items-center justify-center border ${isSpeakingAudio
                        ? "bg-indigo-500/20 border-indigo-400 text-indigo-300 animate-pulse"
                        : "bg-neutral-950 border-neutral-700 text-indigo-400"
                      }`}
                  >
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-neutral-100">
                        AI Technical Interviewer
                      </span>
                      <span className="text-[11px] text-neutral-400">
                        {isPending
                          ? "• Reviewing your explanation..."
                          : isSpeakingAudio
                            ? "• Speaking aloud..."
                            : isListening
                              ? "• Listening to you..."
                              : inFollowUpStage
                                ? "• Follow-up probe active"
                                : "• Ready"}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 mt-1">
                      <Badge
                        variant="outline"
                        className="text-[11px] border-neutral-700 text-neutral-300 bg-neutral-950"
                      >
                        {currentQuestion.skill_name || "Technical"}
                      </Badge>
                      {currentQuestion.topic && (
                        <Badge
                          variant="secondary"
                          className="text-[11px] bg-neutral-800 text-neutral-300"
                        >
                          {currentQuestion.topic}
                        </Badge>
                      )}
                      {currentQuestion.difficulty && (
                        <Badge
                          variant="outline"
                          className="text-[11px] capitalize border-neutral-800 text-neutral-400"
                        >
                          {currentQuestion.difficulty}
                        </Badge>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {speechSupport.synthesisSupported && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        handleToggleListenQuestion(
                          inFollowUpStage && primaryFollowUp
                            ? primaryFollowUp
                            : currentQuestion.question_text
                        )
                      }
                      aria-label={isSpeakingAudio ? "Stop reading audio" : "Read prompt aloud"}
                      className="h-7 text-xs px-2.5 text-neutral-300 hover:text-white hover:bg-neutral-800 cursor-pointer"
                    >
                      {isSpeakingAudio ? (
                        <>
                          <VolumeX className="w-3.5 h-3.5 mr-1 text-indigo-400" /> Stop Audio
                        </>
                      ) : (
                        <>
                          <Volume2 className="w-3.5 h-3.5 mr-1 text-indigo-400" /> Listen
                        </>
                      )}
                    </Button>
                  )}
                  {isEvaluated && renderScorePill(currentQuestion.score)}
                  {isSkipped && (
                    <Badge
                      variant="outline"
                      className="text-xs text-neutral-400 border-neutral-700"
                    >
                      Skipped
                    </Badge>
                  )}
                </div>
              </div>
            </CardHeader>

            <CardContent className="pt-5 space-y-5">
              {/* Primary Prompt */}
              <div>
                <span className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 block mb-1.5">
                  Interview Question
                </span>
                <CardTitle className="text-base sm:text-xl font-semibold text-neutral-100 leading-relaxed whitespace-pre-wrap">
                  {currentQuestion.question_text}
                </CardTitle>
              </div>

              {/* Conversational Follow-Up Stage (shown after evaluation — replaces 10-box clutter) */}
              {isEvaluated && primaryFollowUp && (
                <div className="rounded-xl border border-indigo-500/40 bg-indigo-950/30 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-300">
                      <MessageSquareText className="w-4 h-4" />
                      Interviewer Follow-Up Question
                    </span>
                    {speechSupport.synthesisSupported && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => speakText(primaryFollowUp)}
                        className="h-6 text-[11px] px-2 text-indigo-300 hover:bg-indigo-900/40 cursor-pointer"
                      >
                        <Volume2 className="w-3 h-3 mr-1" /> Replay Probe
                      </Button>
                    )}
                  </div>

                  <p className="text-sm sm:text-base font-medium text-neutral-100 leading-relaxed">
                    {primaryFollowUp}
                  </p>

                  {persistedFollowUp && (
                    <div className="rounded-lg border border-neutral-800 bg-neutral-950/70 p-3 space-y-1.5 text-xs">
                      <span className="text-neutral-400 block">
                        <strong className="text-neutral-200">Your follow-up:</strong>{" "}
                        {persistedFollowUp.response}
                      </span>
                      {persistedFollowUp.coachLine && (
                        <p className="text-emerald-300 flex items-start gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-400" />
                          <span>{persistedFollowUp.coachLine}</span>
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Compact Evaluation Peek (Collapsed by default so the call stays focused!) */}
              {isEvaluated && (
                <div className="rounded-lg border border-neutral-800 bg-neutral-950/60 overflow-hidden">
                  <button
                    type="button"
                    aria-expanded={showInlineRubric}
                    onClick={() => setShowInlineRubric((v) => !v)}
                    className="w-full flex items-center justify-between px-3.5 py-2.5 text-xs font-medium text-neutral-300 hover:text-neutral-100 hover:bg-neutral-900/60 cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                      <span>
                        Initial Answer Feedback Recorded • View quick coaching &amp; reference answer
                      </span>
                    </span>
                    {showInlineRubric ? (
                      <ChevronUp className="w-4 h-4 text-neutral-400" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-neutral-400" />
                    )}
                  </button>

                  {showInlineRubric && (
                    <div className="p-3.5 pt-2.5 border-t border-neutral-800 space-y-3 text-xs">
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                        {RUBRIC_DIMENSIONS.map((dim) => {
                          const val = currentQuestion[dim.key];
                          const hasScore = typeof val === "number" && val >= 1 && val <= 5;
                          return (
                            <div
                              key={dim.key}
                              className="rounded-md border border-neutral-800 bg-neutral-900/70 p-2"
                            >
                              <span className="text-[10px] text-neutral-400 block">
                                {dim.shortLabel}
                              </span>
                              <span className="font-mono font-bold text-neutral-100">
                                {hasScore ? `${val}/5` : "N/A"}
                              </span>
                            </div>
                          );
                        })}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {currentQuestion.strengths && (
                          <div className="p-2.5 rounded-md bg-emerald-950/30 border border-emerald-900/60 text-emerald-200">
                            <span className="font-semibold text-emerald-300 block mb-0.5">
                              What landed:
                            </span>
                            {currentQuestion.strengths}
                          </div>
                        )}
                        {currentQuestion.gaps && (
                          <div className="p-2.5 rounded-md bg-amber-950/30 border border-amber-900/60 text-amber-200">
                            <span className="font-semibold text-amber-300 block mb-0.5">
                              Missing / refine:
                            </span>
                            {currentQuestion.gaps}
                          </div>
                        )}
                      </div>

                      {currentQuestion.improved_answer && (
                        <div className="border border-neutral-800 rounded-md overflow-hidden">
                          <button
                            type="button"
                            aria-expanded={showIdealAnswer}
                            onClick={() => setShowIdealAnswer((v) => !v)}
                            className="w-full flex items-center justify-between px-3 py-2 text-xs font-semibold text-indigo-300 bg-neutral-900/80 hover:bg-neutral-900 cursor-pointer"
                          >
                            <span className="flex items-center gap-1.5">
                              <BookOpen className="w-3.5 h-3.5" /> Ideal Reference Answer
                            </span>
                            {showIdealAnswer ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </button>
                          {showIdealAnswer && (
                            <div className="p-3 text-xs text-neutral-300 whitespace-pre-wrap bg-neutral-950/80 border-t border-neutral-800">
                              {currentQuestion.improved_answer}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Slim Collapsed Optional Answer Structure Guide (defaults closed) */}
              {!isAnswered && framework && (
                <div className="rounded-lg border border-neutral-800 bg-neutral-950/50 overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <button
                      type="button"
                      onClick={() => setShowFramework((v) => !v)}
                      aria-expanded={showFramework}
                      className="flex items-center gap-1.5 text-xs font-medium text-neutral-300 hover:text-neutral-100 cursor-pointer"
                    >
                      <Layers className="w-3.5 h-3.5 text-indigo-400" />
                      <span>{framework.label}</span>
                      <span className="text-[11px] text-neutral-500">(Optional Hint)</span>
                      {showFramework ? (
                        <ChevronUp className="w-3.5 h-3.5 text-neutral-500" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 text-neutral-500" />
                      )}
                    </button>

                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={handleInsertFrameworkOutline}
                      disabled={isPending}
                      className="h-6 text-[11px] px-2 text-indigo-400 hover:text-indigo-300 hover:bg-neutral-900 cursor-pointer"
                    >
                      Insert Outline Headers
                    </Button>
                  </div>

                  {showFramework && (
                    <div className="p-3 pt-2 border-t border-neutral-800 space-y-2.5">
                      <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                        {framework.steps.map((step) => (
                          <div
                            key={step.stepNumber}
                            className="rounded-md border border-neutral-800 bg-neutral-900/70 p-2 space-y-0.5"
                          >
                            <span className="text-[11px] font-semibold text-indigo-400 block">
                              {step.stepNumber}. {step.title}
                            </span>
                            <p className="text-[11px] text-neutral-300 leading-snug">
                              {step.prompt}
                            </p>
                          </div>
                        ))}
                      </div>
                      <input
                        id={`prep-scratchpad-${currentQuestion.id}`}
                        type="text"
                        value={prepNotes}
                        onChange={(e) => setPrepNotes(e.target.value)}
                        placeholder="Quick local keywords scratchpad before speaking..."
                        className="w-full h-8 rounded-md border border-neutral-800 bg-neutral-950 px-2.5 text-xs text-neutral-200 placeholder:text-neutral-600"
                      />
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* RIGHT PANE: Candidate Camera + Voice Recording Studio */}
        <div className="lg:col-span-5 space-y-4">
          <Card className="border-neutral-800 bg-neutral-900/80 shadow-sm overflow-hidden">
            {/* Optional Local Camera Viewport */}
            <div className="p-3 pb-0">
              <div className="relative aspect-video w-full rounded-lg border border-neutral-800 bg-neutral-950 overflow-hidden flex items-center justify-center">
                {cameraEnabled ? (
                  <>
                    <video
                      ref={videoRef}
                      autoPlay
                      muted
                      playsInline
                      className="h-full w-full object-cover -scale-x-100"
                    />
                    <span className="absolute top-2 left-2 rounded-full bg-neutral-950/80 border border-neutral-700 px-2 py-0.5 text-[10px] text-neutral-300">
                      Local preview only • never uploaded
                    </span>
                  </>
                ) : (
                  <div className="text-center px-4 space-y-2">
                    <div className="mx-auto h-10 w-10 rounded-full bg-neutral-900 border border-neutral-800 flex items-center justify-center text-neutral-500">
                      <VideoOff className="w-4 h-4" />
                    </div>
                    <p className="text-xs text-neutral-400">
                      Voice Call Studio Ready (Camera Off)
                    </p>
                  </div>
                )}

                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={toggleCameraPreview}
                  className="absolute bottom-2 right-2 h-7 text-[11px] bg-neutral-900/90 border border-neutral-700 text-neutral-200 hover:bg-neutral-800 cursor-pointer"
                >
                  {cameraEnabled ? (
                    <>
                      <VideoOff className="w-3 h-3 mr-1" /> Turn Off Camera
                    </>
                  ) : (
                    <>
                      <Video className="w-3 h-3 mr-1" /> Enable Camera
                    </>
                  )}
                </Button>
              </div>

              {cameraError && (
                <p className="text-[11px] text-amber-300 mt-1.5">{cameraError}</p>
              )}
            </div>

            <CardContent className="p-4 space-y-3">
              {/* Primary Mic Recording Strip (Live Speech + Universal Audio Clip Fallback) */}
              {(!isAnswered || inFollowUpStage) && (
                <>
                  <div className="rounded-lg border border-neutral-800 bg-neutral-950/80 p-2.5 space-y-2">
                    {(speechSupport.recognitionSupported || recorderSupport.recorderSupported) ? (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          {voiceCaptureMode === "live_speech" && speechSupport.recognitionSupported ? (
                            <Button
                              type="button"
                              size="sm"
                              variant={isListening ? "destructive" : "default"}
                              onClick={() =>
                                toggleVoiceRecording(inFollowUpStage ? "followup" : "main")
                              }
                              disabled={isPending || isTranscribingClip}
                              className={`h-8 text-xs px-3.5 cursor-pointer ${isListening
                                  ? "bg-rose-600 hover:bg-rose-500 text-white"
                                  : "bg-indigo-600 hover:bg-indigo-500 text-white"
                                }`}
                            >
                              {isListening ? (
                                <>
                                  <MicOff className="w-3.5 h-3.5 mr-1.5" /> Stop Recording
                                </>
                              ) : (
                                <>
                                  <Mic className="w-3.5 h-3.5 mr-1.5" />
                                  {inFollowUpStage ? "Record Follow-Up" : "Speak Answer"}
                                </>
                              )}
                            </Button>
                          ) : (
                            <Button
                              type="button"
                              size="sm"
                              variant={isRecordingClip ? "destructive" : "default"}
                              onClick={() =>
                                toggleAudioClipRecording(inFollowUpStage ? "followup" : "main")
                              }
                              disabled={isPending || isTranscribingClip}
                              className={`h-8 text-xs px-3.5 cursor-pointer ${isRecordingClip
                                  ? "bg-rose-600 hover:bg-rose-500 text-white"
                                  : "bg-indigo-600 hover:bg-indigo-500 text-white"
                                }`}
                            >
                              {isRecordingClip ? (
                                <>
                                  <MicOff className="w-3.5 h-3.5 mr-1.5" />
                                  Stop &amp; Transcribe ({formatTimer(clipDurationSeconds)})
                                </>
                              ) : isTranscribingClip ? (
                                <>
                                  <Mic className="w-3.5 h-3.5 mr-1.5 animate-pulse" />
                                  Transcribing...
                                </>
                              ) : (
                                <>
                                  <Mic className="w-3.5 h-3.5 mr-1.5" />
                                  {inFollowUpStage ? "Record Follow-Up Clip" : "Record Voice Clip"}
                                </>
                              )}
                            </Button>
                          )}

                          {/* Mode Switcher when both Live Web Speech & Audio Recorder are available */}
                          {speechSupport.recognitionSupported && recorderSupport.recorderSupported ? (
                            <div className="inline-flex rounded-md border border-neutral-800 bg-neutral-900 p-0.5 text-[11px]">
                              <button
                                type="button"
                                disabled={isListening || isRecordingClip || isTranscribingClip}
                                onClick={() => {
                                  setSpeechError(null);
                                  setVoiceCaptureMode("live_speech");
                                }}
                                className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${voiceCaptureMode === "live_speech"
                                    ? "bg-indigo-600 text-white"
                                    : "text-neutral-400 hover:text-neutral-200"
                                  }`}
                              >
                                Live Mic
                              </button>
                              <button
                                type="button"
                                disabled={isListening || isRecordingClip || isTranscribingClip}
                                onClick={() => {
                                  setSpeechError(null);
                                  setVoiceCaptureMode("audio_clip");
                                }}
                                className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${voiceCaptureMode === "audio_clip"
                                    ? "bg-indigo-600 text-white"
                                    : "text-neutral-400 hover:text-neutral-200"
                                  }`}
                              >
                                Audio Clip
                              </button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-neutral-400">
                              {isListening
                                ? "Listening live..."
                                : isRecordingClip
                                  ? "Recording mic clip..."
                                  : "Mic -> editable transcript"}
                            </span>
                          )}
                        </div>

                        {recordedClip && (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-neutral-800/80">
                            <audio
                              controls
                              src={recordedClip.objectUrl}
                              className="h-7 max-w-[220px]"
                            />
                            <div className="flex items-center gap-1.5">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={isTranscribingClip || isRecordingClip}
                                onClick={() => void transcribeAudioClipPayload(recordedClip)}
                                className="h-6 text-[11px] px-2 border-neutral-700 bg-neutral-900 text-neutral-200 hover:bg-neutral-800 cursor-pointer"
                              >
                                {isTranscribingClip ? "Transcribing..." : "Re-transcribe"}
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={isTranscribingClip}
                                onClick={clearRecordedClip}
                                className="h-6 text-[11px] px-2 text-neutral-400 hover:text-neutral-200"
                              >
                                Clear Clip
                              </Button>
                            </div>
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="flex items-center gap-2 text-xs text-neutral-400">
                        <MicOff className="w-3.5 h-3.5 shrink-0 text-neutral-500" />
                        <span>
                          {speechSupport.unsupportedReason ||
                            "Voice dictation unavailable — type your answer below."}
                        </span>
                      </div>
                    )}
                  </div>

                  {speechError && (
                    <div
                      role="alert"
                      className="p-2 text-xs text-amber-200 bg-amber-950/40 border border-amber-800/70 rounded-md"
                    >
                      {speechError}
                    </div>
                  )}

                  {interimTranscript && (
                    <div
                      aria-live="polite"
                      className="px-3 py-2 text-xs rounded-md bg-indigo-950/40 border border-indigo-800/60 text-indigo-200 italic"
                    >
                      Hearing: {interimTranscript}
                    </div>
                  )}
                </>
              )}

              {/* Answer / Follow-Up Composer */}
              {!isAnswered ? (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor={`answer-input-${currentQuestion.id}`}
                      className="text-xs font-medium text-neutral-300"
                    >
                      Spoken Transcript / Answer
                    </label>
                    {answerText.length > 0 && (
                      <button
                        type="button"
                        onClick={() => updateCurrentDraft("")}
                        disabled={isPending}
                        className="text-[11px] text-neutral-500 hover:text-rose-400 cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>

                  <Textarea
                    id={`answer-input-${currentQuestion.id}`}
                    value={answerText}
                    onChange={(e) => updateCurrentDraft(e.target.value)}
                    placeholder="Speak using the button above or type directly here..."
                    rows={7}
                    maxLength={5000}
                    disabled={isPending}
                    className="border-neutral-800 bg-neutral-950 text-neutral-100 placeholder:text-neutral-600 font-mono text-xs sm:text-sm leading-relaxed p-3 resize-y focus:border-indigo-500"
                  />
                  <div className="flex items-center justify-between text-[11px] text-neutral-500">
                    <span>AI runs only on Submit</span>
                    <span>{answerText.length} / 5,000</span>
                  </div>
                </div>
              ) : inFollowUpStage ? (
                <div className="space-y-1.5">
                  <label
                    htmlFor={`followup-input-${currentQuestion.id}`}
                    className="text-xs font-medium text-indigo-300 block"
                  >
                    Your Follow-Up Explanation
                  </label>
                  <Textarea
                    id={`followup-input-${currentQuestion.id}`}
                    value={followUpAnswerText}
                    onChange={(e) => updateCurrentFollowUpDraft(e.target.value)}
                    placeholder="Speak or type how you handle the interviewer's follow-up probe..."
                    rows={5}
                    maxLength={5000}
                    disabled={isPending}
                    className="border-indigo-800/60 bg-neutral-950 text-neutral-100 placeholder:text-neutral-600 font-mono text-xs sm:text-sm leading-relaxed p-3 resize-y focus:border-indigo-500"
                  />
                </div>
              ) : (
                <div className="p-3 rounded-lg bg-neutral-950/70 border border-neutral-800 text-xs space-y-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 block">
                    Submitted Response
                  </span>
                  <p className="whitespace-pre-wrap text-neutral-200 font-mono leading-relaxed">
                    {currentQuestion.user_answer}
                  </p>
                </div>
              )}

              {isPending && (
                <div
                  role="status"
                  aria-live="polite"
                  className="p-3 rounded-lg bg-indigo-950/40 border border-indigo-800/60 flex items-center gap-2.5 text-xs text-indigo-200"
                >
                  <div className="w-4 h-4 border-2 border-indigo-400 border-t-transparent rounded-full animate-spin motion-reduce:animate-none shrink-0" />
                  <span>{pendingActionLabel}</span>
                </div>
              )}
            </CardContent>

            <CardFooter className="p-4 pt-3 border-t border-neutral-800 flex flex-wrap items-center justify-between gap-2">
              {!isAnswered ? (
                <>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => handleSubmitAnswer(true)}
                      disabled={isPending}
                      className="text-xs border-neutral-700 bg-neutral-900 text-neutral-300 hover:bg-neutral-800 cursor-pointer"
                    >
                      Skip Question
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => handlePauseAndSaveDraft(false)}
                      disabled={isPending}
                      className="text-xs border-neutral-700 bg-neutral-900 text-neutral-300 hover:bg-neutral-800 cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5 mr-1" /> Save Draft &amp; Pause
                    </Button>
                  </div>

                  {isFailed ? (
                    <Button
                      type="button"
                      onClick={handleRetry}
                      disabled={isPending}
                      className="bg-rose-600 hover:bg-rose-500 text-white text-xs px-4 cursor-pointer"
                    >
                      {isPending ? (
                        <ButtonLoader size="xs" label="Retrying..." />
                      ) : (
                        <>
                          <RotateCcw className="w-3.5 h-3.5 mr-1.5" />
                          Retry Evaluation
                        </>
                      )}
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      onClick={() => handleSubmitAnswer(false)}
                      disabled={isPending || answerText.trim().length === 0}
                      className="bg-indigo-600 hover:bg-indigo-500 text-white text-xs px-4 cursor-pointer"
                    >
                      {isPending ? (
                        <ButtonLoader size="xs" label="Evaluating..." />
                      ) : (
                        "Submit Answer & Evaluate"
                      )}
                    </Button>
                  )}
                </>
              ) : inFollowUpStage ? (
                <div className="flex flex-wrap items-center justify-between w-full gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={goToNext}
                    disabled={isPending}
                    className="text-xs border-neutral-700 bg-neutral-900 text-neutral-300 hover:bg-neutral-800 cursor-pointer"
                  >
                    {isLastQuestion ? "Finish Without Follow-Up →" : "Skip Probe & Next →"}
                  </Button>

                  <Button
                    type="button"
                    onClick={handleSubmitFollowUp}
                    disabled={isPending || followUpAnswerText.trim().length === 0}
                    className="bg-indigo-600 hover:bg-indigo-500 text-white text-xs px-4 cursor-pointer"
                  >
                    {isPending ? (
                      <ButtonLoader size="xs" label="Checking..." />
                    ) : (
                      "Submit Follow-Up"
                    )}
                  </Button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between w-full gap-2">
                  <span className="text-xs text-neutral-400">
                    {isSkipped ? "Question skipped." : "Question & follow-up completed."}
                  </span>

                  <Button
                    type="button"
                    onClick={goToNext}
                    disabled={isPending}
                    className="bg-indigo-600 hover:bg-indigo-500 text-white text-xs px-4 flex items-center gap-1.5 cursor-pointer"
                  >
                    {isPending ? (
                      <ButtonLoader size="xs" label="Finishing..." />
                    ) : (
                      <>
                        {isLastQuestion ? "Finish & View Results" : "Next Question"}
                        <ArrowRight className="w-3.5 h-3.5" />
                      </>
                    )}
                  </Button>
                </div>
              )}
            </CardFooter>
          </Card>
        </div>
      </div>
    </div>
  );
}
