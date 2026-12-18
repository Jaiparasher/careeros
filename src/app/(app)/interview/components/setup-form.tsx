"use client";

import * as React from "react";
import { useRef, useTransition } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Layers,
  Mic,
  SlidersHorizontal,
  Target,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ButtonLoader } from "@/components/ui/loading";
import { createMockInterviewAction } from "@/features/interview/mock-actions";

export interface BankQuestionOption {
  id: string;
  skill_category: string;
  skill_name: string;
  topic: string;
  question_title: string;
  difficulty: string;
  question_type?: string;
}

export interface CategoryOption {
  id: string;
  name: string;
}

interface MockInterviewSetupFormProps {
  categories?: CategoryOption[];
  bankQuestions?: BankQuestionOption[];
  initialQuestion?: BankQuestionOption | null;
  initialCategory?: string;
  initialSkill?: string;
}

const INTERVIEW_PRESETS = [
  {
    id: "Java Backend",
    title: "Java Backend",
    description: "Core Java, Spring Boot, JPA, Concurrency, Kafka & SQL",
    badge: "Core Focus",
  },
  {
    id: "Project-Based",
    title: "Project Defense",
    description: "Architecture decisions, Lovable Builder & E-Procurement",
    badge: "Resume",
  },
  {
    id: "DSA",
    title: "DSA & System Design",
    description: "Data structures, LLD, HLD & scalability trade-offs",
    badge: "Design",
  },
  {
    id: "Full Stack",
    title: "Full Stack",
    description: "Java + React, Next.js, TypeScript & REST integration",
    badge: "Full Stack",
  },
  {
    id: "Technical",
    title: "CS Fundamentals",
    description: "DBMS, OS, Computer Networks & backend principles",
    badge: "Broad",
  },
  {
    id: "Mixed",
    title: "Adaptive Mixed",
    description: "Randomized cross-stack senior interview round",
    badge: "Adaptive",
  },
];

const AVAILABLE_SKILLS = [
  "Java",
  "Spring Boot",
  "Spring Framework / Spring Core",
  "Spring Security",
  "Hibernate and JPA",
  "Microservices",
  "REST APIs",
  "SQL",
  "MySQL",
  "PostgreSQL / pgvector (project experience)",
  "Apache Kafka",
  "Docker",
  "Kubernetes",
  "DBMS Fundamentals",
  "React",
  "Next.js",
  "TypeScript",
  "JavaScript",
  "Node.js",
  "Low-Level Design",
  "High-Level Design",
  "Operating Systems",
  "Computer Networks",
  "Lovable AI Builder Project Deep Dive",
  "TCS E-Procurement Project Deep Dive",
];

function isNextRedirectError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const digest = (err as { digest?: unknown }).digest;
  return typeof digest === "string" && digest.startsWith("NEXT_REDIRECT");
}

export function MockInterviewSetupForm({
  categories = [],
  bankQuestions = [],
  initialQuestion = null,
  initialCategory = "",
  initialSkill = "",
}: MockInterviewSetupFormProps) {
  const [isPending, startTransition] = useTransition();
  const [selectedType, setSelectedType] = React.useState<string>("Java Backend");
  const [difficulty, setDifficulty] = React.useState<string>("medium");
  const [questionCount, setQuestionCount] = React.useState<number>(initialQuestion ? 1 : 5);
  const [focusCategory, setFocusCategory] = React.useState<string>(
    initialQuestion?.skill_category || initialCategory || "all"
  );
  const [focusQuestionId, setFocusQuestionId] = React.useState<string>(
    initialQuestion?.id || ""
  );
  const [selectedSkills, setSelectedSkills] = React.useState<string[]>(
    initialSkill ? [initialSkill] : []
  );
  const [showAdvancedFilters, setShowAdvancedFilters] = React.useState<boolean>(
    Boolean(initialQuestion || initialCategory || initialSkill)
  );
  const [error, setError] = React.useState<string | null>(null);

  const durationEstimate = questionCount * 3;

  const filteredQuestions = React.useMemo(() => {
    const base =
      focusCategory && focusCategory !== "all"
        ? bankQuestions.filter((q) => q.skill_category === focusCategory)
        : bankQuestions;
    return base.slice(0, 80);
  }, [bankQuestions, focusCategory]);

  const activeFocusQuestion = React.useMemo(() => {
    if (!focusQuestionId) return null;
    if (initialQuestion?.id === focusQuestionId) return initialQuestion;
    return bankQuestions.find((q) => q.id === focusQuestionId) ?? null;
  }, [focusQuestionId, initialQuestion, bankQuestions]);

  function toggleSkill(skill: string) {
    setSelectedSkills((prev) =>
      prev.includes(skill) ? prev.filter((s) => s !== skill) : [...prev, skill]
    );
  }

  function handleSelectFocusQuestion(qId: string) {
    setFocusQuestionId(qId);
    if (qId && questionCount > 1 && questionCount === 5) {
      setQuestionCount(1);
    }
  }

  const submitLockRef = useRef(false);

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitLockRef.current) return;
    submitLockRef.current = true;
    setError(null);

    const formData = new FormData();
    formData.set("interviewType", selectedType);
    formData.set("difficulty", difficulty);
    formData.set("questionCount", String(questionCount));
    if (focusCategory && focusCategory !== "all") {
      formData.set("focusCategory", focusCategory);
    }
    if (focusQuestionId) {
      formData.set("focusQuestionId", focusQuestionId);
    }
    selectedSkills.forEach((s) => formData.append("skills", s));

    startTransition(async () => {
      let redirected = false;
      try {
        await createMockInterviewAction(formData);
      } catch (err: unknown) {
        if (isNextRedirectError(err)) {
          redirected = true;
          return;
        }
        setError(err instanceof Error ? err.message : "Failed to launch interview call.");
      } finally {
        if (!redirected) {
          submitLockRef.current = false;
        }
      }
    });
  }

  return (
    <Card className="border-neutral-800 bg-neutral-900/70 shadow-sm">
      <CardHeader className="pb-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-indigo-500/15 border border-indigo-500/30 text-indigo-400">
              <Mic className="w-5 h-5" />
            </div>
            <div>
              <CardTitle className="text-lg text-neutral-100">
                Start an Interview Call
              </CardTitle>
              <CardDescription className="text-xs text-neutral-400">
                Pick a track, join the studio room, speak your answer aloud, and handle live follow-up probes.
              </CardDescription>
            </div>
          </div>
        </div>
      </CardHeader>

      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-5">
          {error && (
            <div
              role="alert"
              className="p-3 text-xs text-rose-200 bg-rose-950/50 border border-rose-800 rounded-md"
            >
              {error}
            </div>
          )}

          {/* Selected Single Question Banner */}
          {activeFocusQuestion && (
            <div className="rounded-lg border border-indigo-700/60 bg-indigo-950/40 p-3.5 space-y-1.5">
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-1 min-w-0">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-indigo-300 block">
                    Focused Question Drill
                  </span>
                  <p className="text-sm font-semibold text-neutral-100">
                    {activeFocusQuestion.question_title}
                  </p>
                  <span className="text-xs text-neutral-400 block">
                    {activeFocusQuestion.skill_name} • {activeFocusQuestion.topic} •{" "}
                    <span className="capitalize">{activeFocusQuestion.difficulty}</span>
                  </span>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={isPending}
                  aria-label="Clear focused question"
                  onClick={() => setFocusQuestionId("")}
                  className="h-7 px-2 text-xs text-neutral-400 hover:text-neutral-100 hover:bg-neutral-800"
                >
                  <X className="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>
          )}

          {/* 1. Compact Interview Track Picker */}
          <div className="space-y-2">
            <label className="text-xs font-semibold uppercase tracking-wider text-neutral-300 flex items-center gap-1.5">
              <Target className="w-3.5 h-3.5 text-indigo-400" />
              1. Interview Track
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {INTERVIEW_PRESETS.map((preset) => {
                const isSelected = selectedType === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      setSelectedType(preset.id);
                      setSelectedSkills([]);
                    }}
                    className={`p-3 text-left rounded-lg border transition-colors text-xs flex flex-col justify-between cursor-pointer ${isSelected
                      ? "border-indigo-500 bg-indigo-950/50 text-neutral-100"
                      : "border-neutral-800 bg-neutral-950/60 hover:border-neutral-700 text-neutral-300"
                      }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-1.5 mb-1">
                        <span className="font-semibold text-sm text-neutral-100">
                          {preset.title}
                        </span>
                        <Badge
                          variant="outline"
                          className={`text-[10px] px-1.5 py-0 h-4 ${isSelected
                            ? "border-indigo-500/60 text-indigo-300 bg-indigo-500/10"
                            : "border-neutral-700 text-neutral-400"
                            }`}
                        >
                          {preset.badge}
                        </Badge>
                      </div>
                      <p className="text-[11px] text-neutral-400 line-clamp-2">
                        {preset.description}
                      </p>
                    </div>
                    {isSelected && (
                      <div className="mt-2 text-indigo-400 text-[11px] font-medium flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3" /> Selected
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Difficulty & Question Count Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <span className="text-xs font-semibold uppercase tracking-wider text-neutral-300 block">
                2. Difficulty
              </span>
              <div className="grid grid-cols-4 gap-1 p-1 bg-neutral-950 border border-neutral-800 rounded-lg">
                {[
                  { id: "easy", label: "Easy" },
                  { id: "medium", label: "Medium" },
                  { id: "hard", label: "Hard" },
                  { id: "mixed", label: "Mixed" },
                ].map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => setDifficulty(d.id)}
                    className={`py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${difficulty === d.id
                      ? "bg-indigo-600 text-white"
                      : "text-neutral-400 hover:text-neutral-200 hover:bg-neutral-900"
                      }`}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="text-xs font-semibold uppercase tracking-wider text-neutral-300 block">
                3. Questions
              </span>
              <div className="grid grid-cols-5 gap-1 p-1 bg-neutral-950 border border-neutral-800 rounded-lg">
                {[
                  { count: 1, label: "1 Q" },
                  { count: 3, label: "3 Qs" },
                  { count: 5, label: "5 Qs" },
                  { count: 10, label: "10 Qs" },
                  { count: 15, label: "15 Qs" },
                ].map((qc) => (
                  <button
                    key={qc.count}
                    type="button"
                    onClick={() => setQuestionCount(qc.count)}
                    className={`py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${questionCount === qc.count
                      ? "bg-indigo-600 text-white"
                      : "text-neutral-400 hover:text-neutral-200 hover:bg-neutral-900"
                      }`}
                  >
                    {qc.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Collapsible Advanced Filters (Category, Specific Question & Custom Skills) */}
          <div className="rounded-lg border border-neutral-800 bg-neutral-950/50 overflow-hidden">
            <button
              type="button"
              aria-expanded={showAdvancedFilters}
              onClick={() => setShowAdvancedFilters((prev) => !prev)}
              className="w-full flex items-center justify-between px-3.5 py-2.5 text-xs font-medium text-neutral-300 hover:text-neutral-100 hover:bg-neutral-900/60 transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <SlidersHorizontal className="w-3.5 h-3.5 text-indigo-400" />
                <span>
                  Target Specific Category, Question or Skills
                  {selectedSkills.length > 0 ? ` (${selectedSkills.length} selected)` : ""}
                </span>
              </span>
              {showAdvancedFilters ? (
                <ChevronUp className="w-4 h-4 text-neutral-400" />
              ) : (
                <ChevronDown className="w-4 h-4 text-neutral-400" />
              )}
            </button>

            {showAdvancedFilters && (
              <div className="p-3.5 pt-3 border-t border-neutral-800 space-y-4">
                {(categories.length > 0 || bankQuestions.length > 0) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {categories.length > 0 && (
                      <div className="space-y-1.5">
                        <label
                          htmlFor="interview-focus-category"
                          className="text-xs font-medium text-neutral-300 flex items-center gap-1.5"
                        >
                          <Layers className="w-3.5 h-3.5 text-indigo-400" />
                          Technical Category
                        </label>
                        <select
                          id="interview-focus-category"
                          aria-label="Filter by technical category"
                          disabled={isPending}
                          value={focusCategory}
                          onChange={(e) => {
                            setFocusCategory(e.target.value);
                            if (focusQuestionId) setFocusQuestionId("");
                          }}
                          className="h-9 w-full rounded-md border border-neutral-700 bg-neutral-900 px-2.5 text-xs text-neutral-100"
                        >
                          <option value="all">Use Track Preset Categories</option>
                          {categories.map((cat) => (
                            <option key={cat.id} value={cat.id}>
                              {cat.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {bankQuestions.length > 0 && (
                      <div className="space-y-1.5">
                        <label
                          htmlFor="interview-focus-question"
                          className="text-xs font-medium text-neutral-300 block"
                        >
                          Pick Specific Question
                        </label>
                        <select
                          id="interview-focus-question"
                          aria-label="Pick a specific question from bank"
                          disabled={isPending}
                          value={focusQuestionId}
                          onChange={(e) => handleSelectFocusQuestion(e.target.value)}
                          className="h-9 w-full rounded-md border border-neutral-700 bg-neutral-900 px-2.5 text-xs text-neutral-100"
                        >
                          <option value="">Auto-select balanced questions</option>
                          {filteredQuestions.map((q) => (
                            <option key={q.id} value={q.id}>
                              [{q.skill_name}] {q.question_title}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                )}

                <div>
                  <span className="text-xs text-neutral-400 block mb-2">
                    Focus Skills (optional):
                  </span>
                  <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto pr-1">
                    {AVAILABLE_SKILLS.map((skill) => {
                      const isSelected = selectedSkills.includes(skill);
                      return (
                        <button
                          key={skill}
                          type="button"
                          disabled={isPending}
                          onClick={() => toggleSkill(skill)}
                          className={`text-xs px-2.5 py-1 rounded-full border transition-colors cursor-pointer ${isSelected
                            ? "bg-indigo-600 text-white border-indigo-500"
                            : "bg-neutral-900 text-neutral-300 border-neutral-700 hover:border-neutral-600"
                            }`}
                        >
                          {skill}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Launch Bar */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 border-t border-neutral-800">
            <div className="flex items-center gap-2 text-xs text-neutral-400">
              <Clock className="w-4 h-4 text-neutral-500" />
              <span>
                Est. duration:{" "}
                <strong className="text-neutral-200">~{durationEstimate} min</strong> ({questionCount}{" "}
                {questionCount === 1 ? "question" : "questions"} + spoken follow-ups)
              </span>
            </div>

            <Button
              type="submit"
              disabled={isPending}
              className="w-full sm:w-auto bg-indigo-600 hover:bg-indigo-500 text-white font-medium px-6 cursor-pointer"
            >
              {isPending ? (
                <ButtonLoader label="Opening Studio..." />
              ) : (
                <div className="flex items-center gap-2">
                  <Mic className="w-4 h-4" />
                  {focusQuestionId ? "Start Question Practice" : "Start Interview Call"}
                </div>
              )}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
