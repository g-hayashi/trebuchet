import { createFileRoute } from "@tanstack/react-router";
import { ExportPage } from "@/features/export/ExportPage";

export const Route = createFileRoute("/e/$entityId/export")({
  component: ExportRoute,
});

function ExportRoute() {
  const { entityId } = Route.useParams();
  return <ExportPage entityId={entityId} />;
}
