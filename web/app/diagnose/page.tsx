import type { Metadata } from "next";
import { DiagnosisStudio } from "../../components/diagnose/studio";
import "./studio.css";

export const metadata: Metadata = {
  title: "AgentForge | Diagnose a broken build",
  description: "Upload a repository, Dockerfile, or build logs and get an evidence-backed diagnosis and proposed repair in your browser.",
};

export default function DiagnosePage() {
  return <DiagnosisStudio/>;
}
