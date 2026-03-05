import { ClientOnly } from "@/components/ClientOnly";
import { TaskProgressPanel } from "@/modules/quant_task/components/TaskProgressPanel";

type Props = {
  params: Promise<{ taskId: string }>;
};

export default async function QuantTaskPage({ params }: Props) {
  const resolved = await params;
  const taskID = decodeURIComponent(resolved.taskId);

  return (
    <ClientOnly
      fallback={
        <div style={{ padding: 24, color: "var(--text-muted)", fontSize: 14 }}>
          正在加载任务面板...
        </div>
      }
    >
      <TaskProgressPanel taskID={taskID} />
    </ClientOnly>
  );
}
