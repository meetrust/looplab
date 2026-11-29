import { Slider as SliderPrimitive } from "@base-ui/react/slider";
import { cn } from "@/lib/utils";

/** labelledBy 指向页面上可见的标签元素（Tight Surface：每个字段都要有看得见的标签）。 */
function Slider({ className, labelledBy, ...props }: SliderPrimitive.Root.Props & { labelledBy?: string }) {
  return (
    <SliderPrimitive.Root className={cn("cn-slider-root", className)} data-slot="slider" thumbAlignment="edge" {...props}>
      <SliderPrimitive.Control className="cn-slider">
        <SliderPrimitive.Track data-slot="slider-track" className="cn-slider-track">
          <SliderPrimitive.Indicator data-slot="slider-range" className="cn-slider-range" />
        </SliderPrimitive.Track>
        <SliderPrimitive.Thumb data-slot="slider-thumb" className="cn-slider-thumb" aria-labelledby={labelledBy} />
      </SliderPrimitive.Control>
    </SliderPrimitive.Root>
  );
}

export { Slider };
