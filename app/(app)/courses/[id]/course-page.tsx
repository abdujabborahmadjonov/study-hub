"use client";

import { useParams } from "next/navigation";
import { CourseView } from "@/components/course-view";
import { EmptyState } from "@/components/ui";

export function CoursePage() {
  const params = useParams<{ id: string }>();
  const courseId = Number(params.id);
  if (!Number.isInteger(courseId) || courseId <= 0) {
    return <EmptyState title="Course not found">That is not a valid Canvas course id.</EmptyState>;
  }
  // Remount per course so tab state and data do not leak between courses.
  return <CourseView key={courseId} courseId={courseId} />;
}
