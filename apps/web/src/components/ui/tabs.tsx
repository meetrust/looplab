import { Tabs as TabsPrimitive } from "@base-ui/react/tabs";
import { cn } from "@/lib/utils";

/** 分段式单选标签（Tight Surface SlideTabs）：选中底块由 Base UI Indicator 从旧位置滑到新位置。 */
function Tabs({ className, ...props }: TabsPrimitive.Root.Props) {
  return <TabsPrimitive.Root data-slot="tabs" className={cn("cn-tabs", className)} {...props} />;
}

function TabsList({ className, children, size = "default", ...props }: TabsPrimitive.List.Props & { size?: "default" | "sm" }) {
  return (
    <TabsPrimitive.List data-slot="tabs-list" data-size={size} className={cn("cn-tabs-list", className)} {...props}>
      {children}
      <TabsPrimitive.Indicator className="cn-tabs-indicator" />
    </TabsPrimitive.List>
  );
}

function TabsTrigger({ className, ...props }: TabsPrimitive.Tab.Props) {
  return <TabsPrimitive.Tab data-slot="tabs-trigger" className={cn("cn-tabs-trigger", className)} {...props} />;
}

function TabsContent({ className, ...props }: TabsPrimitive.Panel.Props) {
  return <TabsPrimitive.Panel data-slot="tabs-content" className={cn("cn-tabs-content", className)} {...props} />;
}

export { Tabs, TabsList, TabsTrigger, TabsContent };
