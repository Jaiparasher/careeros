-- Migration 0015: ATS Resume Optimizer & Auto-PDF
-- Tables for Master LaTeX Templates, ATS Optimization Runs, and Generated Version Artifacts.

-- ============================================================================
-- 1. Master LaTeX Templates Table
-- ============================================================================
create table if not exists public.resume_latex_templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  name text not null,
  description text,
  category text not null default 'software_engineering',
  raw_tex text not null,
  preamble text not null,
  body_skeleton text not null,
  is_default boolean not null default false,
  is_system boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint resume_latex_templates_owner_check check (
    (is_system = true and user_id is null) or
    (is_system = false and user_id is not null)
  )
);

-- Index for fast user + system template lookup
create index if not exists resume_latex_templates_user_idx
  on public.resume_latex_templates(user_id, is_system);

-- At most one default template per user
create unique index if not exists resume_latex_templates_user_default_uidx
  on public.resume_latex_templates(user_id)
  where (is_default = true and user_id is not null);

-- Enable RLS
alter table public.resume_latex_templates enable row level security;

-- Policies for templates:
-- Everyone can read system templates and their own custom templates
drop policy if exists "resume_latex_templates_select" on public.resume_latex_templates;
create policy "resume_latex_templates_select"
  on public.resume_latex_templates
  for select
  using (is_system = true or auth.uid() = user_id);

-- Users can insert only their own custom templates
drop policy if exists "resume_latex_templates_insert" on public.resume_latex_templates;
create policy "resume_latex_templates_insert"
  on public.resume_latex_templates
  for insert
  with check (auth.uid() = user_id and is_system = false);

-- Users can update only their own custom templates
drop policy if exists "resume_latex_templates_update" on public.resume_latex_templates;
create policy "resume_latex_templates_update"
  on public.resume_latex_templates
  for update
  using (auth.uid() = user_id and is_system = false)
  with check (auth.uid() = user_id and is_system = false);

-- Users can delete only their own custom templates
drop policy if exists "resume_latex_templates_delete" on public.resume_latex_templates;
create policy "resume_latex_templates_delete"
  on public.resume_latex_templates
  for delete
  using (auth.uid() = user_id and is_system = false);

-- Automatic updated_at trigger
drop trigger if exists resume_latex_templates_updated_at on public.resume_latex_templates;
create trigger resume_latex_templates_updated_at
  before update on public.resume_latex_templates
  for each row execute function public.set_updated_at();


-- ============================================================================
-- 2. Resume Optimizations Table (ATS Runs)
-- ============================================================================
create table if not exists public.resume_optimizations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  template_id uuid references public.resume_latex_templates(id) on delete set null,
  base_resume_id uuid,
  job_description_id uuid,
  application_id uuid,
  target_role text not null,
  company_name text not null,
  raw_jd_text text not null,
  initial_score numeric(5,2) check (initial_score is null or (initial_score >= 0 and initial_score <= 100)),
  final_score numeric(5,2) check (final_score is null or (final_score >= 0 and final_score <= 100)),
  score_breakdown jsonb not null default '{}'::jsonb,
  keyword_analysis jsonb not null default '{}'::jsonb,
  bullet_diff jsonb not null default '[]'::jsonb,
  status text not null default 'draft' check (status in ('draft', 'optimizing', 'compiled', 'failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint resume_optimizations_id_user_id_key unique (id, user_id)
);

-- Composite foreign keys enforcing same-user ownership
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'resume_optimizations_app_owner_fk'
      and conrelid = 'public.resume_optimizations'::regclass
  ) then
    alter table public.resume_optimizations
      add constraint resume_optimizations_app_owner_fk
      foreign key (application_id, user_id)
      references public.job_applications(id, user_id)
      on delete set null (application_id);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'resume_optimizations_jd_owner_fk'
      and conrelid = 'public.resume_optimizations'::regclass
  ) then
    alter table public.resume_optimizations
      add constraint resume_optimizations_jd_owner_fk
      foreign key (job_description_id, user_id)
      references public.job_descriptions(id, user_id)
      on delete set null (job_description_id);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'resume_optimizations_base_resume_owner_fk'
      and conrelid = 'public.resume_optimizations'::regclass
  ) then
    alter table public.resume_optimizations
      add constraint resume_optimizations_base_resume_owner_fk
      foreign key (base_resume_id, user_id)
      references public.resumes(id, user_id)
      on delete set null (base_resume_id);
  end if;
end $$;

-- Indexes for fast retrieval
create index if not exists resume_optimizations_user_created_idx
  on public.resume_optimizations (user_id, created_at desc);

create index if not exists resume_optimizations_user_app_idx
  on public.resume_optimizations (user_id, application_id);

-- Enable RLS
alter table public.resume_optimizations enable row level security;

drop policy if exists "resume_optimizations_owner_all" on public.resume_optimizations;
create policy "resume_optimizations_owner_all"
  on public.resume_optimizations
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Automatic updated_at trigger
drop trigger if exists resume_optimizations_updated_at on public.resume_optimizations;
create trigger resume_optimizations_updated_at
  before update on public.resume_optimizations
  for each row execute function public.set_updated_at();


-- ============================================================================
-- 3. Resume Optimization Versions Table (LaTeX Source & PDF Artifacts)
-- ============================================================================
create table if not exists public.resume_optimization_versions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  optimization_id uuid not null,
  version_number integer not null default 1 check (version_number > 0),
  latex_source text not null,
  storage_path text,
  page_count integer check (page_count is null or page_count > 0),
  compiler_status text not null default 'pending'
    check (compiler_status in ('pending', 'success', 'syntax_error', 'overflow_error', 'failed')),
  compiler_logs text,
  created_at timestamptz not null default now(),
  constraint resume_opt_versions_id_user_id_key unique (id, user_id),
  constraint resume_opt_versions_opt_ver_uidx unique (optimization_id, version_number),
  constraint resume_opt_versions_opt_owner_fk foreign key (optimization_id, user_id)
    references public.resume_optimizations(id, user_id) on delete cascade
);

create index if not exists resume_opt_versions_user_opt_idx
  on public.resume_optimization_versions (user_id, optimization_id, version_number desc);

-- Enable RLS
alter table public.resume_optimization_versions enable row level security;

drop policy if exists "resume_opt_versions_owner_all" on public.resume_optimization_versions;
create policy "resume_opt_versions_owner_all"
  on public.resume_optimization_versions
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);


-- ============================================================================
-- 4. Seed Clean Default SDE Overleaf Template
-- ============================================================================
insert into public.resume_latex_templates (
  id,
  user_id,
  name,
  description,
  category,
  raw_tex,
  preamble,
  body_skeleton,
  is_default,
  is_system
)
values (
  '00000000-0000-0000-0000-000000000001',
  null,
  'Software Engineer Classic (Overleaf)',
  'Battle-tested single-column SDE resume template. Uses sourcesanspro, fontawesome5, and strict glyphtounicode ATS parsability.',
  'software_engineering',
  $TEX$\documentclass[letterpaper,11pt]{article}
\usepackage{latexsym}
\usepackage[empty]{fullpage}
\usepackage{titlesec}
\usepackage{marvosym}
\usepackage[usenames,dvipsnames]{color}
\usepackage{verbatim}
\usepackage{enumitem}
\usepackage[hidelinks]{hyperref}
\usepackage{fancyhdr}
\usepackage[english]{babel}
\usepackage{tabularx}
\usepackage{sourcesanspro}
\usepackage{fontawesome5}

\input{glyphtounicode}
\pdfgentounicode=1

\pagestyle{fancy}
\fancyhf{}
\fancyfoot{}
\renewcommand{\headrulewidth}{0pt}
\renewcommand{\footrulewidth}{0pt}

\addtolength{\oddsidemargin}{-0.5in}
\addtolength{\evensidemargin}{-0.5in}
\addtolength{\textwidth}{1in}
\addtolength{\topmargin}{-.5in}
\addtolength{\textheight}{1.0in}

\urlstyle{same}

\raggedbottom
\raggedright
\setlength{\tabcolsep}{0in}

\titleformat{\section}{
  \vspace{-4pt}\scshape\raggedright\large
}{}{0em}{}[\color{black}\titlerule \vspace{-5pt}]

\newcommand{\resumeItem}[1]{
  \item\small{
    {#1 \vspace{-2pt}}
  }
}

\newcommand{\resumeSubheading}[4]{
  \vspace{-2pt}\item
    \begin{tabular*}{0.97\textwidth}[t]{l@{\extracolsep{\fill}}r}
      \textbf{#1} & #2 \\
      \textit{\small#3} & \textit{\small #4} \\
    \end{tabular*}\vspace{-7pt}
}

\newcommand{\resumeProjectHeading}[2]{
  \vspace{-2pt}\item
    \begin{tabular*}{0.97\textwidth}{l@{\extracolsep{\fill}}r}
      \small#1 & #2 \\
    \end{tabular*}\vspace{-7pt}
}

\newcommand{\resumeSubHeadingListStart}{\begin{itemize}[leftmargin=0.15in, label={}]}
\newcommand{\resumeSubHeadingListEnd}{\end{itemize}}
\newcommand{\resumeItemListStart}{\begin{itemize}[leftmargin=0.15in, label=\textbullet]}
\newcommand{\resumeItemListEnd}{\end{itemize}\vspace{-5pt}}

\begin{document}

\begin{center}
    \textbf{\Huge \scshape Alex Morgan} \\ \vspace{2pt}
    \small \faPhone* 555-019-2834 $|$ \faEnvelope \href{mailto:alex.morgan@example.com}{\underline{alex.morgan@example.com}} $|$ 
    \faLinkedin \href{https://linkedin.com/in/alexmorgan}{\underline{linkedin.com/in/alexmorgan}} $|$
    \faGithub \href{https://github.com/alexmorgan}{\underline{github.com/alexmorgan}}
\end{center}

\section{Professional Summary}
\small{Results-driven Software Engineer with 4+ years of experience in backend development, distributed microservices, and cloud architectures. Proven track record of designing scalable REST APIs and event-driven data pipelines using Java, Spring Boot, and Apache Kafka.}

\section{Education}
  \resumeSubHeadingListStart
    \resumeSubheading
      {State University of Technology}{City, State}
      {Bachelor of Science in Computer Science; GPA: 3.8/4.0}{Aug 2018 -- May 2022}
  \resumeSubHeadingListEnd

\section{Technical Skills}
 \begin{itemize}[leftmargin=0.15in, label={}]
    \small{\item{
     \textbf{Languages}{: Java, TypeScript, JavaScript, SQL, Python} \\
     \textbf{Frameworks}{: Spring Boot, Spring Security, Hibernate/JPA, Next.js, Node.js} \\
     \textbf{Cloud \& DevOps}{: AWS (S3, EC2), Docker, Kubernetes, CI/CD, Git} \\
     \textbf{Data \& Messaging}{: PostgreSQL, MySQL, Redis, Apache Kafka, REST APIs}
    }}
 \end{itemize}

\section{Experience}
  \resumeSubHeadingListStart
    \resumeSubheading
      {Software Development Engineer}{July 2022 -- Present}
      {FinTech Global Solutions}{San Francisco, CA}
      \resumeItemListStart
        \resumeItem{Architected and deployed 15+ microservices using Java 17 and Spring Boot, serving 2M+ active accounts with 99.98\% uptime.}
        \resumeItem{Engineered event-driven transaction ledger using Apache Kafka, reducing payment settlement latency from 450ms to 95ms.}
        \resumeItem{Optimized high-volume PostgreSQL indexing and connection pools, decreasing average API query latency by 42\%.}
        \resumeItem{Implemented role-based access control and OAuth2/JWT security filters across internal and external payment gateway endpoints.}
      \resumeItemListEnd

    \resumeSubheading
      {Associate Software Engineer}{Jan 2021 -- June 2022}
      {TechCorp Innovations}{Austin, TX}
      \resumeItemListStart
        \resumeItem{Developed scalable RESTful APIs with Spring Boot and Hibernate JPA, handling 500K+ daily analytics requests.}
        \resumeItem{Created Redis distributed caching layer to offload repetitive database lookups, slashing read load on primary DB by 60\%.}
        \resumeItem{Authored comprehensive JUnit and Mockito test suites, elevating overall service test coverage from 64\% to 88\%.}
      \resumeItemListEnd
  \resumeSubHeadingListEnd

\section{Projects}
  \resumeSubHeadingListStart
    \resumeProjectHeading
      {\textbf{Distributed Event Pipeline} $|$ \emph{Java, Spring Boot, Kafka, Docker, AWS}}{May 2023}
      \resumeItemListStart
        \resumeItem{Built resilient streaming ingestion system processing 10,000+ events/sec with automated dead-letter queue recovery.}
        \resumeItem{Packaged multi-container architecture using Docker Compose and orchestrated deployment on AWS ECS with zero downtime.}
      \resumeItemListEnd
  \resumeSubHeadingListEnd

\end{document}$TEX$,
  $PREAMBLE$\documentclass[letterpaper,11pt]{article}
\usepackage{latexsym}
\usepackage[empty]{fullpage}
\usepackage{titlesec}
\usepackage{marvosym}
\usepackage[usenames,dvipsnames]{color}
\usepackage{verbatim}
\usepackage{enumitem}
\usepackage[hidelinks]{hyperref}
\usepackage{fancyhdr}
\usepackage[english]{babel}
\usepackage{tabularx}
\usepackage{sourcesanspro}
\usepackage{fontawesome5}

\input{glyphtounicode}
\pdfgentounicode=1

\pagestyle{fancy}
\fancyhf{}
\fancyfoot{}
\renewcommand{\headrulewidth}{0pt}
\renewcommand{\footrulewidth}{0pt}

\addtolength{\oddsidemargin}{-0.5in}
\addtolength{\evensidemargin}{-0.5in}
\addtolength{\textwidth}{1in}
\addtolength{\topmargin}{-.5in}
\addtolength{\textheight}{1.0in}

\urlstyle{same}

\raggedbottom
\raggedright
\setlength{\tabcolsep}{0in}

\titleformat{\section}{
  \vspace{-4pt}\scshape\raggedright\large
}{}{0em}{}[\color{black}\titlerule \vspace{-5pt}]

\newcommand{\resumeItem}[1]{
  \item\small{
    {#1 \vspace{-2pt}}
  }
}

\newcommand{\resumeSubheading}[4]{
  \vspace{-2pt}\item
    \begin{tabular*}{0.97\textwidth}[t]{l@{\extracolsep{\fill}}r}
      \textbf{#1} & #2 \\
      \textit{\small#3} & \textit{\small #4} \\
    \end{tabular*}\vspace{-7pt}
}

\newcommand{\resumeProjectHeading}[2]{
  \vspace{-2pt}\item
    \begin{tabular*}{0.97\textwidth}{l@{\extracolsep{\fill}}r}
      \small#1 & #2 \\
    \end{tabular*}\vspace{-7pt}
}

\newcommand{\resumeSubHeadingListStart}{\begin{itemize}[leftmargin=0.15in, label={}]}
\newcommand{\resumeSubHeadingListEnd}{\end{itemize}}
\newcommand{\resumeItemListStart}{\begin{itemize}[leftmargin=0.15in, label=\textbullet]}
\newcommand{\resumeItemListEnd}{\end{itemize}\vspace{-5pt}}$PREAMBLE$,
  $BODY$\begin{center}
    \textbf{\Huge \scshape Alex Morgan} \\ \vspace{2pt}
    \small \faPhone* 555-019-2834 $|$ \faEnvelope \href{mailto:alex.morgan@example.com}{\underline{alex.morgan@example.com}} $|$ 
    \faLinkedin \href{https://linkedin.com/in/alexmorgan}{\underline{linkedin.com/in/alexmorgan}} $|$
    \faGithub \href{https://github.com/alexmorgan}{\underline{github.com/alexmorgan}}
\end{center}

\section{Professional Summary}
\small{Results-driven Software Engineer with 4+ years of experience in backend development, distributed microservices, and cloud architectures. Proven track record of designing scalable REST APIs and event-driven data pipelines using Java, Spring Boot, and Apache Kafka.}

\section{Education}
  \resumeSubHeadingListStart
    \resumeSubheading
      {State University of Technology}{City, State}
      {Bachelor of Science in Computer Science; GPA: 3.8/4.0}{Aug 2018 -- May 2022}
  \resumeSubHeadingListEnd

\section{Technical Skills}
 \begin{itemize}[leftmargin=0.15in, label={}]
    \small{\item{
     \textbf{Languages}{: Java, TypeScript, JavaScript, SQL, Python} \\
     \textbf{Frameworks}{: Spring Boot, Spring Security, Hibernate/JPA, Next.js, Node.js} \\
     \textbf{Cloud \& DevOps}{: AWS (S3, EC2), Docker, Kubernetes, CI/CD, Git} \\
     \textbf{Data \& Messaging}{: PostgreSQL, MySQL, Redis, Apache Kafka, REST APIs}
    }}
 \end{itemize}

\section{Experience}
  \resumeSubHeadingListStart
    \resumeSubheading
      {Software Development Engineer}{July 2022 -- Present}
      {FinTech Global Solutions}{San Francisco, CA}
      \resumeItemListStart
        \resumeItem{Architected and deployed 15+ microservices using Java 17 and Spring Boot, serving 2M+ active accounts with 99.98\% uptime.}
        \resumeItem{Engineered event-driven transaction ledger using Apache Kafka, reducing payment settlement latency from 450ms to 95ms.}
        \resumeItem{Optimized high-volume PostgreSQL indexing and connection pools, decreasing average API query latency by 42\%.}
        \resumeItem{Implemented role-based access control and OAuth2/JWT security filters across internal and external payment gateway endpoints.}
      \resumeItemListEnd

    \resumeSubheading
      {Associate Software Engineer}{Jan 2021 -- June 2022}
      {TechCorp Innovations}{Austin, TX}
      \resumeItemListStart
        \resumeItem{Developed scalable RESTful APIs with Spring Boot and Hibernate JPA, handling 500K+ daily analytics requests.}
        \resumeItem{Created Redis distributed caching layer to offload repetitive database lookups, slashing read load on primary DB by 60\%.}
        \resumeItem{Authored comprehensive JUnit and Mockito test suites, elevating overall service test coverage from 64\% to 88\%.}
      \resumeItemListEnd
  \resumeSubHeadingListEnd

\section{Projects}
  \resumeSubHeadingListStart
    \resumeProjectHeading
      {\textbf{Distributed Event Pipeline} $|$ \emph{Java, Spring Boot, Kafka, Docker, AWS}}{May 2023}
      \resumeItemListStart
        \resumeItem{Built resilient streaming ingestion system processing 10,000+ events/sec with automated dead-letter queue recovery.}
        \resumeItem{Packaged multi-container architecture using Docker Compose and orchestrated deployment on AWS ECS with zero downtime.}
      \resumeItemListEnd
  \resumeSubHeadingListEnd$BODY$,
  true,
  true
)
on conflict (id) do update
set name = excluded.name,
    description = excluded.description,
    raw_tex = excluded.raw_tex,
    preamble = excluded.preamble,
    body_skeleton = excluded.body_skeleton;
