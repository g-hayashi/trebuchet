import { createFileRoute } from "@tanstack/react-router";
import { TaxParametersPage } from "@/features/tax-parameters/TaxParametersPage";

export const Route = createFileRoute("/settings/tax-parameters")({
  component: TaxParametersPage,
});
