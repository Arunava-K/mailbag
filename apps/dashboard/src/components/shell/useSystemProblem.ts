import { useEffect, useState } from "react";
import { useApiStatus, useBuildDrift } from "@/lib/queries";

export interface SystemProblem {
  text: string;
  tone: "warning" | "danger";
}

/** What is wrong with the API or the builds, or null. The shell shows nothing while all is well. */
export function useSystemProblem(): SystemProblem | null {
  const status = useApiStatus();
  const { drift } = useBuildDrift();
  const [slow, setSlow] = useState(false);
  // A normal first check is over in a moment; only a long one is worth mentioning.
  useEffect(() => {
    if (status !== "checking") return setSlow(false);
    const t = setTimeout(() => setSlow(true), 2000);
    return () => clearTimeout(t);
  }, [status]);

  if (status === "offline") return { text: "API unreachable", tone: "danger" };
  if (status === "degraded") return { text: "API degraded", tone: "warning" };
  if (status === "checking") return slow ? { text: "Checking API…", tone: "warning" } : null;
  return drift ? { text: "Builds out of sync", tone: "warning" } : null;
}
