const DIGITS = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];

/**
 * Tight Surface NumberRoll：数值变化时只滚动变了的数位（bundle.css 的 .roll 样式，过渡用 dur / ease）。
 * 首屏直接显示最终值，不从 0 计数；读屏读 .sr-only 里的真实数值。
 * 数位按“从右数第几位”做 key，位数变化时个位、十位仍对齐。
 */
export function NumberRoll({ value, className }: { value: string; className?: string }) {
  const chars = [...value];
  return (
    <span className={className}>
      <span className="roll" aria-hidden="true">
        {chars.map((ch, i) => {
          const place = chars.length - i;
          return /\d/.test(ch) ? (
            <span key={`d${place}`} className="roll-d">
              <span className="roll-z">0</span>
              <span className="roll-s" style={{ "--d": ch } as React.CSSProperties}>
                {DIGITS.map((d) => (
                  <span key={d}>{d}</span>
                ))}
              </span>
            </span>
          ) : (
            <span key={`s${place}`}>{ch}</span>
          );
        })}
      </span>
      <span className="sr-only">{value}</span>
    </span>
  );
}
