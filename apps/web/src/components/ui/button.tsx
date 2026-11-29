import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

/** 操作按钮：default 描边 36px；primary 琥珀淡底（每组最多一个）；danger；ghost；sm 26px（表格与工具栏）。 */
const buttonVariants = cva("cn-button", {
  variants: {
    variant: {
      default: "cn-button-variant-default",
      primary: "cn-button-variant-primary",
      danger: "cn-button-variant-danger",
      ghost: "cn-button-variant-ghost",
    },
    size: {
      default: "cn-button-size-default",
      sm: "cn-button-size-sm",
      icon: "cn-button-size-icon",
    },
  },
  defaultVariants: { variant: "default", size: "default" },
});

function Button({ className, variant, size, ...props }: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return <ButtonPrimitive data-slot="button" className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}

export { Button, buttonVariants };
