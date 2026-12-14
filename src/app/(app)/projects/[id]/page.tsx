import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { getRequestUser } from "@/lib/supabase/server";
import {
  getProjectById,
  getProjectFeatures,
  getProjectBugs,
} from "@/features/projects/service";
import { ProjectWorkspace } from "../components/project-workspace";

interface ProjectDetailPageProps {
  params: Promise<{
    id: string;
  }>;
  searchParams: Promise<{
    tab?: string;
  }>;
}

export default async function ProjectDetailPage({
  params,
  searchParams,
}: ProjectDetailPageProps) {
  const [{ id }, resolvedSearchParams, { supabase, user }] = await Promise.all([
    params,
    searchParams,
    getRequestUser(),
  ]);

  if (!user) {
    redirect("/login");
  }

  if (!z.string().uuid().safeParse(id).success) {
    notFound();
  }

  const project = await getProjectById(supabase, user.id, id);

  if (!project) {
    notFound();
  }

  const [features, bugs] = await Promise.all([
    getProjectFeatures(supabase, user.id, id),
    getProjectBugs(supabase, user.id, id),
  ]);

  return (
    <ProjectWorkspace
      project={project}
      features={features}
      bugs={bugs}
      initialTab={resolvedSearchParams.tab || "overview"}
    />
  );
}
