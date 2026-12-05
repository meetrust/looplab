import { ChevronDown } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

type NativeSelectProps = Omit<ComponentProps<"select">, "multiple" | "size">;

export function NativeSelect({ className, ...props }: NativeSelectProps) {
  return (
    <div className="cn-select">
      <select {...props} data-slot="select" className={cn("cn-input", className)} />
      <ChevronDown aria-hidden="true" focusable="false" />
    </div>
  );
}
