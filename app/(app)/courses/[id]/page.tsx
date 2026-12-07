import { Suspense } from "react";
import { CoursePage } from "./course-page";

export default function Page() {
  return (
    <Suspense fallback={null}>
      <CoursePage />
    </Suspense>
  );
}
