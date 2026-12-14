import catalogData from "../../../seed-data/interview-skills-catalog.json";
import { parseValidIsoDatePrefix } from "@/lib/domain/dates";
import { calculateCourseProgress } from "@/lib/domain/progress";
import type {
  DashboardModuleSummary,
  LearningModule,
  LearningTopic,
} from "./service";

export type ProgressStatus = "not_started" | "in_progress" | "completed";
export type CurriculumTrack = "core" | "supporting";

export interface CourseProgressSummary {
  modules: DashboardModuleSummary[];
  aggregateProgress: number;
  totalModules: number;
  completedCount: number;
  inProgressCount: number;
  notStartedCount: number;
  inProgressModule: DashboardModuleSummary | null;
  nextIncompleteModule: DashboardModuleSummary | null;
}

export interface CurriculumTopicNode {
  id: string;
  order: number;
  name: string;
  categoryName: string;
  skillSlug: string | null;
  priority: LearningTopic["priority"];
  confidenceScore: number | null;
  assessmentStatus: LearningTopic["assessment_status"];
  interviewReady: boolean;
  evidenceNotes: string | null;
  lastRevisedAt: string | null;
  nextRevisionAt: string | null;
  isCompleted: boolean;
  isRevisionDue: boolean;
  rawTopic: LearningTopic;
}

export interface CurriculumModuleNode {
  id: string;
  kind: "course_module" | "topic_module";
  categorySlug: string;
  order: number;
  title: string;
  subtitle: string;
  status: ProgressStatus;
  progressPercent: number;
  topicCount: number;
  completedTopicCount: number;
  revisionDueCount: number;
  isLocked: boolean;
  prerequisites: string[];
  questionBankSkillSlug: string | null;
  questionCount: number;
  courseModule: LearningModule | null;
  topics: CurriculumTopicNode[];
}

export interface CurriculumCategoryNode {
  slug: string;
  name: string;
  description: string;
  track: CurriculumTrack;
  order: number;
  moduleCount: number;
  completedModuleCount: number;
  inProgressModuleCount: number;
  courseModuleCount: number;
  completedCourseModuleCount: number;
  topicCount: number;
  completedTopicCount: number;
  revisionDueCount: number;
  progressPercent: number;
  status: ProgressStatus;
  modules: CurriculumModuleNode[];
}

export interface NextLearningTarget {
  kind: "revision_topic" | "topic" | "course_module";
  title: string;
  subtitle: string;
  categorySlug: string;
  moduleId: string;
  topicId?: string;
  isRevisionDue: boolean;
  href: string;
}

export interface CurriculumOverview {
  pathName: string;
  pathDescription: string;
  overallCourseCompletionPercent: number;
  totalCourseModules: number;
  completedCourseModules: number;
  inProgressCourseModules: number;
  notStartedCourseModules: number;
  totalCurriculumModules: number;
  completedCurriculumModules: number;
  inProgressCurriculumModules: number;
  totalTopics: number;
  completedTopics: number;
  remainingTopics: number;
  topicsProgressPercent: number;
  revisionDueTopics: number;
  nextTarget: NextLearningTarget | null;
}

export interface CurriculumTree {
  overview: CurriculumOverview;
  categories: CurriculumCategoryNode[];
  partialEmptyHints: {
    hasCourseModules: boolean;
    hasTopics: boolean;
  };
}

export interface CurriculumFilterOptions {
  categorySlug?: string;
  status?: "all" | "not_started" | "in_progress" | "completed" | "revision_due";
  search?: string;
  track?: "all" | "core" | "supporting";
}

interface CategorySpec {
  slug: string;
  name: string;
  description: string;
  track: CurriculumTrack;
  order: number;
  courseModuleNumbers: number[];
  skillSlugs: string[];
  fallbackTopicCategories: string[];
}

const CATEGORY_SPECS: readonly CategorySpec[] = [
  {
    slug: "java-fundamentals",
    name: "Java Fundamentals & Concurrency",
    description:
      "Core Java semantics, OOP, Collections, Streams, JVM memory/GC, and Spring Boot multithreading.",
    track: "core",
    order: 1,
    courseModuleNumbers: [18],
    skillSlugs: ["java"],
    fallbackTopicCategories: ["Java"],
  },
  {
    slug: "sql-databases",
    name: "SQL, Databases & Persistence",
    description:
      "Relational modeling, SQL querying and indexing, transactions, Hibernate/JPA, and caching.",
    track: "core",
    order: 2,
    courseModuleNumbers: [3, 11],
    skillSlugs: ["sql", "mysql", "hibernate-jpa", "dbms", "postgresql-pgvector", "mongodb"],
    fallbackTopicCategories: ["Computer Science"],
  },
  {
    slug: "spring-boot",
    name: "Spring & Spring Boot Backend",
    description:
      "IoC/DI, auto-configuration, Spring MVC, testing, AOP, production features, and reactive flows.",
    track: "core",
    order: 3,
    courseModuleNumbers: [1, 2, 4, 7, 10, 19, 20],
    skillSlugs: ["spring-framework", "spring-boot"],
    fallbackTopicCategories: ["Spring"],
  },
  {
    slug: "rest-and-security",
    name: "REST APIs & Spring Security",
    description:
      "HTTP design, validation, Spring Security filter chain, JWT auth, WebSockets/SSE, and API docs.",
    track: "core",
    order: 4,
    courseModuleNumbers: [5, 6],
    skillSlugs: ["spring-security", "rest-apis", "jwt", "websockets-sse", "postman", "swagger-openapi"],
    fallbackTopicCategories: [],
  },
  {
    slug: "microservices-kafka",
    name: "Microservices, Kafka & Event-Driven",
    description:
      "Service decomposition, API gateways, resilience patterns, and Apache Kafka messaging.",
    track: "core",
    order: 5,
    courseModuleNumbers: [12, 13, 14],
    skillSlugs: ["microservices", "apache-kafka"],
    fallbackTopicCategories: ["Backend Engineering"],
  },
  {
    slug: "devops-cloud",
    name: "DevOps, Delivery & Spring AI",
    description:
      "Docker, Kubernetes, Maven, Git, CI/CD deployment, AWS foundations, and Spring AI RAG.",
    track: "core",
    order: 6,
    courseModuleNumbers: [8, 9, 15, 16, 17],
    skillSlugs: ["docker", "kubernetes", "git-github", "maven", "cicd", "spring-ai", "aws-foundations"],
    fallbackTopicCategories: [],
  },
  {
    slug: "system-design",
    name: "System Design & CS Fundamentals",
    description:
      "Low-Level Design with SOLID/patterns, High-Level distributed architecture, OS, and networking.",
    track: "core",
    order: 7,
    courseModuleNumbers: [],
    skillSlugs: ["lld", "hld", "operating-systems", "computer-networks"],
    fallbackTopicCategories: ["System Design"],
  },
  {
    slug: "projects-behavioral",
    name: "Projects & Behavioural Defense",
    description:
      "TCS E-Procurement and Lovable AI Builder architecture stories, delivery habits, and HR/STAR answers.",
    track: "core",
    order: 8,
    courseModuleNumbers: [],
    skillSlugs: ["tcs-project-deep-dive", "lovable-project-deep-dive", "behavioral", "agile-scrum"],
    fallbackTopicCategories: ["Interview Skills"],
  },
  {
    slug: "frontend-supporting",
    name: "Frontend & Full-Stack Support",
    description:
      "React, Redux, Next.js, JavaScript, TypeScript, Node/Express, Firebase, and C/C++ resume skills.",
    track: "supporting",
    order: 9,
    courseModuleNumbers: [],
    skillSlugs: [
      "react",
      "redux",
      "nextjs",
      "javascript",
      "typescript",
      "nodejs",
      "expressjs",
      "firebase",
      "c",
      "cpp",
    ],
    fallbackTopicCategories: ["Frontend", "Web"],
  },
];

interface CatalogSkillEntry {
  slug: string;
  name: string;
  categoryName: string;
  topics: string[];
}

const CATALOG_SKILLS_BY_SLUG: Map<string, CatalogSkillEntry> = (() => {
  const map = new Map<string, CatalogSkillEntry>();
  for (const cat of catalogData.categories) {
    for (const skill of cat.skills) {
      map.set(skill.slug, {
        slug: skill.slug,
        name: skill.name,
        categoryName: cat.name,
        topics: skill.topics,
      });
    }
  }
  return map;
})();

const COURSE_MODULE_TO_CATEGORY: Map<number, string> = (() => {
  const map = new Map<number, string>();
  for (const spec of CATEGORY_SPECS) {
    for (const num of spec.courseModuleNumbers) {
      map.set(num, spec.slug);
    }
  }
  return map;
})();

export function getCourseModuleStatus(percent: number): ProgressStatus {
  const num = Number(percent) || 0;
  if (num >= 100) return "completed";
  if (num > 0) return "in_progress";
  return "not_started";
}

export function isTopicCompleted(
  topic: Pick<LearningTopic, "assessment_status" | "interview_ready">
): boolean {
  return topic.assessment_status === "strong" || Boolean(topic.interview_ready);
}

export { parseValidIsoDatePrefix };

export function isTopicRevisionDue(
  topic: Pick<LearningTopic, "assessment_status" | "next_revision_at">,
  todayStr: string
): boolean {
  const validToday =
    parseValidIsoDatePrefix(todayStr) ?? new Date().toISOString().slice(0, 10);
  const validNextRevision = parseValidIsoDatePrefix(topic.next_revision_at);

  // If a topic is marked `needs_work` without an explicit future deferral date, it is due immediately.
  if (topic.assessment_status === "needs_work") {
    if (validNextRevision && validNextRevision > validToday) {
      return false;
    }
    return true;
  }

  if (validNextRevision && validNextRevision <= validToday) {
    return true;
  }
  return false;
}

/**
 * Shared deterministic course progress calculator used by Dashboard and Learning pages.
 */
export function summarizeCourseProgress(
  rawModules: Array<Pick<LearningModule, "module_number" | "title" | "completion_percent">>
): CourseProgressSummary {
  const sorted = [...rawModules].sort((a, b) => Number(a.module_number) - Number(b.module_number));
  const modules: DashboardModuleSummary[] = sorted.map((m) => ({
    module_number: Number(m.module_number),
    title: String(m.title),
    completion_percent: Number(m.completion_percent) || 0,
  }));

  const aggregateProgress = calculateCourseProgress(modules);
  const completedCount = modules.filter((m) => m.completion_percent >= 100).length;
  const inProgressCount = modules.filter(
    (m) => m.completion_percent > 0 && m.completion_percent < 100
  ).length;
  const notStartedCount = modules.filter((m) => m.completion_percent <= 0).length;
  const inProgressModule =
    modules.find((m) => m.completion_percent > 0 && m.completion_percent < 100) ?? null;
  const nextIncompleteModule =
    inProgressModule ?? modules.find((m) => m.completion_percent < 100) ?? null;

  return {
    modules,
    aggregateProgress,
    totalModules: modules.length,
    completedCount,
    inProgressCount,
    notStartedCount,
    inProgressModule,
    nextIncompleteModule,
  };
}

export function deriveLearningPathMeta(targetRoles?: string[] | null): {
  pathName: string;
  pathDescription: string;
} {
  const roles = (targetRoles || []).map((r) => r.trim()).filter(Boolean);
  const hasJava = roles.some((r) => r.toLowerCase().includes("java"));
  const hasFullStack = roles.some((r) => r.toLowerCase().includes("full"));

  if (hasJava && hasFullStack) {
    return {
      pathName: "Java Backend & Full-Stack Engineering",
      pathDescription:
        "Core Java, Spring Boot, SQL, distributed systems, and verified resume skill progression.",
    };
  }
  if (roles.length > 0 && !hasJava) {
    return {
      pathName: `${roles[0]} Preparation Path`,
      pathDescription:
        "Progressive backend and interview-readiness curriculum ordered from fundamentals to system design.",
    };
  }
  return {
    pathName: "Java Backend Developer Path",
    pathDescription:
      "Structured progression from Core Java, SQL, and Spring Boot to Microservices, System Design, and Project Defense.",
  };
}

/**
 * Maps existing user `learning_modules` (Coding Shuttle) and `learning_topics`
 * into an ordered `Learning Path -> Category -> Module -> Topic` tree without creating
 * duplicate items or forcing empty categories.
 */
export function buildLearningCurriculum(params: {
  modules: LearningModule[];
  topics: LearningTopic[];
  questionCountsBySkill?: Record<string, number>;
  targetRoles?: string[] | null;
  todayStr?: string;
}): CurriculumTree {
  const {
    modules,
    topics,
    questionCountsBySkill = {},
    targetRoles,
    todayStr = new Date().toISOString().slice(0, 10),
  } = params;

  const sortedModules = [...modules].sort(
    (a, b) => Number(a.module_number) - Number(b.module_number)
  );
  const courseSummary = summarizeCourseProgress(sortedModules);
  const { pathName, pathDescription } = deriveLearningPathMeta(targetRoles);

  // Index DB topics by exact `category:::name` (normalized lowercase for safe fallback)
  const topicByKey = new Map<string, LearningTopic>();
  for (const t of topics) {
    const key = `${t.category.trim().toLowerCase()}:::${t.name.trim().toLowerCase()}`;
    if (!topicByKey.has(key)) {
      topicByKey.set(key, t);
    }
  }

  const claimedTopicIds = new Set<string>();
  const categories: CurriculumCategoryNode[] = [];

  for (const spec of CATEGORY_SPECS) {
    const moduleNodes: CurriculumModuleNode[] = [];
    let nextModuleOrder = 1;

    // 1. Map matching Coding Shuttle course modules belonging to this category
    const categoryCourseModules = sortedModules.filter(
      (m) => (COURSE_MODULE_TO_CATEGORY.get(Number(m.module_number)) ?? "spring-boot") === spec.slug
    );

    for (const cm of categoryCourseModules) {
      const pct = Math.max(0, Math.min(100, Number(cm.completion_percent) || 0));
      const status = getCourseModuleStatus(pct);
      moduleNodes.push({
        id: `course-${cm.id}`,
        kind: "course_module",
        categorySlug: spec.slug,
        order: nextModuleOrder++,
        title: cm.title,
        subtitle: `${cm.course_name} • Module ${cm.module_number}`,
        status,
        progressPercent: Math.round(pct),
        topicCount: 0,
        completedTopicCount: 0,
        revisionDueCount: 0,
        isLocked: false,
        prerequisites: [],
        questionBankSkillSlug: null,
        questionCount: 0,
        courseModule: cm,
        topics: [],
      });
    }

    // 2. Map skill concept modules from catalog topics using existing learning_topics rows (1-to-1)
    for (const skillSlug of spec.skillSlugs) {
      const catalogSkill = CATALOG_SKILLS_BY_SLUG.get(skillSlug);
      if (!catalogSkill) continue;

      const mappedTopics: CurriculumTopicNode[] = [];
      catalogSkill.topics.forEach((topicTitle, idx) => {
        const lookupKey = `${catalogSkill.categoryName.toLowerCase()}:::${topicTitle.toLowerCase()}`;
        const raw = topicByKey.get(lookupKey);
        if (!raw || claimedTopicIds.has(raw.id)) return;

        claimedTopicIds.add(raw.id);
        mappedTopics.push({
          id: raw.id,
          order: idx + 1,
          name: raw.name,
          categoryName: raw.category,
          skillSlug,
          priority: raw.priority,
          confidenceScore: raw.confidence_score,
          assessmentStatus: raw.assessment_status,
          interviewReady: Boolean(raw.interview_ready),
          evidenceNotes: raw.evidence_notes,
          lastRevisedAt: raw.last_revised_at,
          nextRevisionAt: raw.next_revision_at,
          isCompleted: isTopicCompleted(raw),
          isRevisionDue: isTopicRevisionDue(raw, todayStr),
          rawTopic: raw,
        });
      });

      if (mappedTopics.length === 0) continue;

      const completedCount = mappedTopics.filter((t) => t.isCompleted).length;
      const activeOrDueCount = mappedTopics.filter(
        (t) =>
          !t.isCompleted &&
          (t.assessmentStatus === "progressing" || t.assessmentStatus === "needs_work")
      ).length;
      const revDueCount = mappedTopics.filter((t) => t.isRevisionDue).length;
      const pct = Math.round((completedCount / mappedTopics.length) * 100);
      const status: ProgressStatus =
        completedCount === mappedTopics.length
          ? "completed"
          : completedCount > 0 || activeOrDueCount > 0
            ? "in_progress"
            : "not_started";

      moduleNodes.push({
        id: `skill-${skillSlug}`,
        kind: "topic_module",
        categorySlug: spec.slug,
        order: nextModuleOrder++,
        title: catalogSkill.name,
        subtitle: `${catalogSkill.categoryName} • ${mappedTopics.length} concept topics`,
        status,
        progressPercent: pct,
        topicCount: mappedTopics.length,
        completedTopicCount: completedCount,
        revisionDueCount: revDueCount,
        isLocked: false,
        prerequisites: [],
        questionBankSkillSlug: skillSlug,
        questionCount: questionCountsBySkill[skillSlug] ?? 0,
        courseModule: null,
        topics: mappedTopics,
      });
    }

    // 3. Attach any user-custom or baseline topics belonging to fallback categories cleanly
    const unmatchedForSpec = topics
      .filter(
        (t) =>
          !claimedTopicIds.has(t.id) &&
          spec.fallbackTopicCategories.some(
            (fc) => fc.toLowerCase() === t.category.trim().toLowerCase()
          )
      )
      .sort((a, b) => a.name.localeCompare(b.name));

    if (unmatchedForSpec.length > 0) {
      const mappedExtra: CurriculumTopicNode[] = unmatchedForSpec.map((raw, idx) => {
        claimedTopicIds.add(raw.id);
        return {
          id: raw.id,
          order: idx + 1,
          name: raw.name,
          categoryName: raw.category,
          skillSlug: null,
          priority: raw.priority,
          confidenceScore: raw.confidence_score,
          assessmentStatus: raw.assessment_status,
          interviewReady: Boolean(raw.interview_ready),
          evidenceNotes: raw.evidence_notes,
          lastRevisedAt: raw.last_revised_at,
          nextRevisionAt: raw.next_revision_at,
          isCompleted: isTopicCompleted(raw),
          isRevisionDue: isTopicRevisionDue(raw, todayStr),
          rawTopic: raw,
        };
      });

      const completedCount = mappedExtra.filter((t) => t.isCompleted).length;
      const activeCount = mappedExtra.filter(
        (t) =>
          !t.isCompleted &&
          (t.assessmentStatus === "progressing" || t.assessmentStatus === "needs_work")
      ).length;
      const revDueCount = mappedExtra.filter((t) => t.isRevisionDue).length;
      const pct = Math.round((completedCount / mappedExtra.length) * 100);
      const status: ProgressStatus =
        completedCount === mappedExtra.length
          ? "completed"
          : completedCount > 0 || activeCount > 0
            ? "in_progress"
            : "not_started";

      moduleNodes.push({
        id: `custom-${spec.slug}`,
        kind: "topic_module",
        categorySlug: spec.slug,
        order: nextModuleOrder++,
        title: `${spec.name} Topics`,
        subtitle: `Tracked topic checklist • ${mappedExtra.length} topics`,
        status,
        progressPercent: pct,
        topicCount: mappedExtra.length,
        completedTopicCount: completedCount,
        revisionDueCount: revDueCount,
        isLocked: false,
        prerequisites: [],
        questionBankSkillSlug: null,
        questionCount: 0,
        courseModule: null,
        topics: mappedExtra,
      });
    }

    // Do not create empty categories if no verified user records map to them
    if (moduleNodes.length === 0) continue;

    const categoryCompletedModules = moduleNodes.filter((m) => m.status === "completed").length;
    const categoryInProgressModules = moduleNodes.filter((m) => m.status === "in_progress").length;
    const catCourseMods = moduleNodes.filter((m) => m.kind === "course_module");
    const catTopics = moduleNodes.flatMap((m) => m.topics);
    const catCompletedTopics = catTopics.filter((t) => t.isCompleted).length;
    const catRevDue = catTopics.filter((t) => t.isRevisionDue).length;

    const catPct =
      moduleNodes.length > 0
        ? Math.round(
          moduleNodes.reduce((sum, m) => sum + m.progressPercent, 0) / moduleNodes.length
        )
        : 0;
    const catStatus: ProgressStatus =
      categoryCompletedModules === moduleNodes.length
        ? "completed"
        : categoryCompletedModules > 0 || categoryInProgressModules > 0
          ? "in_progress"
          : "not_started";

    categories.push({
      slug: spec.slug,
      name: spec.name,
      description: spec.description,
      track: spec.track,
      order: spec.order,
      moduleCount: moduleNodes.length,
      completedModuleCount: categoryCompletedModules,
      inProgressModuleCount: categoryInProgressModules,
      courseModuleCount: catCourseMods.length,
      completedCourseModuleCount: catCourseMods.filter((m) => m.status === "completed").length,
      topicCount: catTopics.length,
      completedTopicCount: catCompletedTopics,
      revisionDueCount: catRevDue,
      progressPercent: catPct,
      status: catStatus,
      modules: moduleNodes,
    });
  }

  // Catch-all for any custom topics whose category does not match the catalog or fallbacks
  const remainingCustom = topics
    .filter((t) => !claimedTopicIds.has(t.id))
    .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));

  if (remainingCustom.length > 0) {
    const mapped: CurriculumTopicNode[] = remainingCustom.map((raw, idx) => ({
      id: raw.id,
      order: idx + 1,
      name: raw.name,
      categoryName: raw.category,
      skillSlug: null,
      priority: raw.priority,
      confidenceScore: raw.confidence_score,
      assessmentStatus: raw.assessment_status,
      interviewReady: Boolean(raw.interview_ready),
      evidenceNotes: raw.evidence_notes,
      lastRevisedAt: raw.last_revised_at,
      nextRevisionAt: raw.next_revision_at,
      isCompleted: isTopicCompleted(raw),
      isRevisionDue: isTopicRevisionDue(raw, todayStr),
      rawTopic: raw,
    }));
    const completedCount = mapped.filter((t) => t.isCompleted).length;
    const activeCount = mapped.filter(
      (t) =>
        !t.isCompleted &&
        (t.assessmentStatus === "progressing" || t.assessmentStatus === "needs_work")
    ).length;
    const revDueCount = mapped.filter((t) => t.isRevisionDue).length;
    const pct = Math.round((completedCount / mapped.length) * 100);
    const status: ProgressStatus =
      completedCount === mapped.length
        ? "completed"
        : completedCount > 0 || activeCount > 0
          ? "in_progress"
          : "not_started";

    categories.push({
      slug: "custom-topics",
      name: "Additional Tracked Topics",
      description: "Additional custom or legacy topics recorded in your profile.",
      track: "supporting",
      order: 10,
      moduleCount: 1,
      completedModuleCount: status === "completed" ? 1 : 0,
      inProgressModuleCount: status === "in_progress" ? 1 : 0,
      courseModuleCount: 0,
      completedCourseModuleCount: 0,
      topicCount: mapped.length,
      completedTopicCount: completedCount,
      revisionDueCount: revDueCount,
      progressPercent: pct,
      status,
      modules: [
        {
          id: "custom-additional",
          kind: "topic_module",
          categorySlug: "custom-topics",
          order: 1,
          title: "Custom Learning Topics",
          subtitle: `${mapped.length} tracked topics`,
          status,
          progressPercent: pct,
          topicCount: mapped.length,
          completedTopicCount: completedCount,
          revisionDueCount: revDueCount,
          isLocked: false,
          prerequisites: [],
          questionBankSkillSlug: null,
          questionCount: 0,
          courseModule: null,
          topics: mapped,
        },
      ],
    });
  }

  const allCurriculumModules = categories.flatMap((c) => c.modules);
  const completedTopics = topics.filter(isTopicCompleted).length;
  const revisionDueTopics = topics.filter((t) => isTopicRevisionDue(t, todayStr)).length;
  const nextTarget = selectNextLearningTargetFromTree(categories, courseSummary);

  return {
    overview: {
      pathName,
      pathDescription,
      overallCourseCompletionPercent: courseSummary.aggregateProgress,
      totalCourseModules: courseSummary.totalModules,
      completedCourseModules: courseSummary.completedCount,
      inProgressCourseModules: courseSummary.inProgressCount,
      notStartedCourseModules: courseSummary.notStartedCount,
      totalCurriculumModules: allCurriculumModules.length,
      completedCurriculumModules: allCurriculumModules.filter((m) => m.status === "completed").length,
      inProgressCurriculumModules: allCurriculumModules.filter((m) => m.status === "in_progress")
        .length,
      totalTopics: topics.length,
      completedTopics,
      remainingTopics: Math.max(0, topics.length - completedTopics),
      topicsProgressPercent:
        topics.length > 0 ? Math.round((completedTopics / topics.length) * 100) : 0,
      revisionDueTopics,
      nextTarget,
    },
    categories,
    partialEmptyHints: {
      hasCourseModules: modules.length > 0,
      hasTopics: topics.length > 0,
    },
  };
}

function selectNextLearningTargetFromTree(
  categories: CurriculumCategoryNode[],
  courseSummary: CourseProgressSummary
): NextLearningTarget | null {
  const coreCategories = categories.filter((c) => c.track === "core");
  const prioritizedCategories =
    coreCategories.length > 0 ? [...coreCategories, ...categories.filter((c) => c.track !== "core")] : categories;

  // 1. Due topic revision in curriculum order (core Java Backend first)
  for (const cat of prioritizedCategories) {
    for (const mod of cat.modules) {
      const dueTopic = mod.topics.find((t) => t.isRevisionDue);
      if (dueTopic) {
        return {
          kind: "revision_topic",
          title: dueTopic.name,
          subtitle: `Revision due in ${mod.title} (${cat.name})`,
          categorySlug: cat.slug,
          moduleId: mod.id,
          topicId: dueTopic.id,
          isRevisionDue: true,
          href: `/learning?category=${encodeURIComponent(cat.slug)}&status=revision_due`,
        };
      }
    }
  }

  // 2. Next unmastered high-priority core topic in curriculum order (Learn Concepts priority)
  for (const cat of prioritizedCategories) {
    for (const mod of cat.modules) {
      const highIncomplete = mod.topics.find(
        (t) => !t.isCompleted && t.priority === "high"
      );
      if (highIncomplete) {
        return {
          kind: "topic",
          title: highIncomplete.name,
          subtitle: `Next P0/high-priority topic in ${mod.title} (${cat.name})`,
          categorySlug: cat.slug,
          moduleId: mod.id,
          topicId: highIncomplete.id,
          isRevisionDue: false,
          href: `/learning?category=${encodeURIComponent(cat.slug)}`,
        };
      }
    }
  }

  // 3. Active in-progress course module or next incomplete course module
  const targetCourseModule = courseSummary.inProgressModule ?? courseSummary.nextIncompleteModule;
  if (targetCourseModule) {
    const modNum = targetCourseModule.module_number;
    const catSlug = COURSE_MODULE_TO_CATEGORY.get(modNum) ?? "spring-boot";
    const matchedCat = categories.find((c) => c.slug === catSlug);
    const matchedMod = matchedCat?.modules.find(
      (m) => m.courseModule?.module_number === modNum
    );
    const isInProgress = Boolean(courseSummary.inProgressModule);
    return {
      kind: "course_module",
      title: `Module ${modNum}: ${targetCourseModule.title}`,
      subtitle: isInProgress
        ? `Continue active course module (${targetCourseModule.completion_percent}% complete)`
        : `Next course module in ${matchedCat?.name ?? catSlug}`,
      categorySlug: catSlug,
      moduleId: matchedMod?.id ?? `course-${modNum}`,
      isRevisionDue: false,
      href: `/learning?category=${encodeURIComponent(catSlug)}`,
    };
  }

  // 5. Any remaining unmastered topic
  for (const cat of prioritizedCategories) {
    for (const mod of cat.modules) {
      const nextAny = mod.topics.find((t) => !t.isCompleted);
      if (nextAny) {
        return {
          kind: "topic",
          title: nextAny.name,
          subtitle: `Continue ${mod.title} in ${cat.name}`,
          categorySlug: cat.slug,
          moduleId: mod.id,
          topicId: nextAny.id,
          isRevisionDue: false,
          href: `/learning?category=${encodeURIComponent(cat.slug)}`,
        };
      }
    }
  }

  return null;
}

/**
 * Shared selector for Today Dashboard and Learning Overview so progression order is identical.
 */
export function selectNextLearningTarget(params: {
  modules: Array<Pick<LearningModule, "module_number" | "title" | "completion_percent"> & Partial<LearningModule>>;
  topics: LearningTopic[];
  todayStr?: string;
}): NextLearningTarget | null {
  const normalizedModules: LearningModule[] = params.modules.map((m) => ({
    id: m.id ?? `mod-${m.module_number}`,
    user_id: m.user_id ?? "",
    course_key: m.course_key ?? "coding-shuttle-cohort-4",
    module_key: m.module_key ?? `coding-shuttle-cohort-4-module-${m.module_number}`,
    course_name: m.course_name ?? "Spring Boot 0 to 100 Cohort 4.0",
    provider: m.provider ?? "Coding Shuttle",
    module_number: Number(m.module_number),
    title: String(m.title),
    completion_percent: Number(m.completion_percent) || 0,
    notes: m.notes ?? null,
    resource_url: m.resource_url ?? null,
    last_studied_at: m.last_studied_at ?? null,
    created_at: m.created_at ?? "",
    updated_at: m.updated_at ?? "",
  }));

  const tree = buildLearningCurriculum({
    modules: normalizedModules,
    topics: params.topics,
    todayStr: params.todayStr,
  });
  return tree.overview.nextTarget;
}

/**
 * Applies lightweight deterministic search & status/category filters to the curriculum tree.
 */
export function filterLearningCurriculum(
  tree: CurriculumTree,
  filters: CurriculumFilterOptions
): CurriculumCategoryNode[] {
  const query = (filters.search || "").trim().toLowerCase();
  const statusFilter = filters.status || "all";
  const trackFilter = filters.track || "all";
  const categorySlug = filters.categorySlug || "";

  const filtered: CurriculumCategoryNode[] = [];

  for (const cat of tree.categories) {
    if (categorySlug && cat.slug !== categorySlug) continue;
    if (!categorySlug && trackFilter !== "all" && cat.track !== trackFilter) continue;

    const matchingModules: CurriculumModuleNode[] = [];

    for (const mod of cat.modules) {
      const catMatchesQuery = query.length > 0 && cat.name.toLowerCase().includes(query);
      const modMatchesQuery =
        query.length === 0 ||
        catMatchesQuery ||
        mod.title.toLowerCase().includes(query) ||
        mod.subtitle.toLowerCase().includes(query);

      let visibleTopics = mod.topics;
      if (query.length > 0 && !modMatchesQuery) {
        visibleTopics = mod.topics.filter(
          (t) =>
            t.name.toLowerCase().includes(query) ||
            t.categoryName.toLowerCase().includes(query)
        );
      }

      if (statusFilter === "revision_due") {
        visibleTopics = visibleTopics.filter((t) => t.isRevisionDue);
      } else if (statusFilter !== "all") {
        // When filtering by completion status, filter topic lists for topic modules and match module status cleanly
        if (mod.kind === "topic_module") {
          const filteredByTopicState = visibleTopics.filter((t) => {
            if (statusFilter === "completed") return t.isCompleted;
            if (statusFilter === "in_progress") {
              return (
                !t.isCompleted &&
                (t.assessmentStatus === "progressing" || t.assessmentStatus === "needs_work")
              );
            }
            return t.assessmentStatus === "not_assessed";
          });
          if (filteredByTopicState.length > 0) {
            visibleTopics = filteredByTopicState;
          } else if (mod.status !== statusFilter) {
            continue;
          }
        } else if (mod.status !== statusFilter) {
          continue;
        }
      }

      if (statusFilter === "revision_due" && mod.kind === "course_module") {
        continue;
      }

      if (query.length > 0 && !modMatchesQuery && visibleTopics.length === 0) {
        continue;
      }

      if (statusFilter === "revision_due" && visibleTopics.length === 0) {
        continue;
      }

      matchingModules.push({
        ...mod,
        topics: visibleTopics,
      });
    }

    if (matchingModules.length > 0) {
      filtered.push({
        ...cat,
        modules: matchingModules,
      });
    }
  }

  return filtered;
}
