import { Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTheme } from "@/lib/theme";

export function ThemeToggle() {
  const [theme, setTheme] = useTheme();
  const day = theme === "day";
  return (
    <Button className="theme-btn" aria-pressed={day} onClick={() => setTheme(day ? "night" : "day")}>
      {day ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
      <span className="btn-label">{day ? "白昼主题" : "暗夜主题"}</span>
    </Button>
  );
}
