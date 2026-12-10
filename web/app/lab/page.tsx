import type { Metadata } from "next";
import { PublicLab } from "../../components/public-lab";

export const metadata: Metadata = {
  title: "AgentForge Lab | Try ten MCP reliability scenarios",
  description: "Run MCP incident exercises in your browser and inspect the evidence, fault recovery, and evaluation checks.",
};
export default function Page() { return <PublicLab />; }
