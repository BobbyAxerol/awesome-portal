import { RunEntryLink } from "../features/ai-native/shell/RunEntryLink";
import { useAiNativeAvailability } from "../features/ai-native/state/entryAvailability";
import type { ReturnOrigin } from "../features/ai-native/state/returnContext";

/** Compact right-aligned AI Native handoff row for standalone Research routes. */
export function ResearchAiNativeEntryRow({
  runId,
  from,
  maxWidth = "max-w-[1440px]",
}: {
  runId: string;
  from: ReturnOrigin;
  maxWidth?: string;
}) {
  const availability = useAiNativeAvailability();
  if (!runId) return null;
  return (
    <div
      className={`no-print mx-auto flex w-full ${maxWidth} justify-end px-6 pt-3`}
      data-ai-native-entry-row
    >
      <RunEntryLink runId={runId} availability={availability} from={from} fromRef={runId} />
    </div>
  );
}
