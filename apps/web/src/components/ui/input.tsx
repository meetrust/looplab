import { Input as InputPrimitive } from "@base-ui/react/input";
import type * as React from "react";
import { cn } from "@/lib/utils";

function Input({ className, ...props }: React.ComponentProps<typeof InputPrimitive>) {
  return <InputPrimitive data-slot="input" className={cn("cn-input", className)} {...props} />;
}

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return <textarea data-slot="textarea" className={cn("cn-input cn-textarea", className)} {...props} />;
}

function Label({ className, ...props }: React.ComponentProps<"label">) {
  // biome-ignore lint: label 由调用方通过 htmlFor 关联
  return <label data-slot="label" className={cn("cn-label", className)} {...props} />;
}

export { Input, Textarea, Label };
