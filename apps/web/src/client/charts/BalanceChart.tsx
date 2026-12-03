import { useElementSize } from "@mantine/hooks";
import { LABEL, labelFits, type Block, type Columns } from "../balance-chart.ts";
import { formatPercent, formatYen } from "../money.ts";
import { Tip } from "../ui.tsx";

const HEIGHT = 280;
const COLUMN_GAP = 4;
const BLOCK_GAP = 2;

// The classic balance sheet: assets on the left, and on the right what they
// answer to, liabilities over net worth. Each block carries its name and
// amount when they fit; the tooltip and the legend carry them otherwise.
export function BalanceChart({ columns }: { columns: Columns }) {
  const { ref, width } = useElementSize<HTMLDivElement>();
  const columnWidth = Math.max((width - COLUMN_GAP) / 2, 0);
  const sides = [
    { title: "資産", blocks: columns.assets, x: 0 },
    { title: "負債・純資産", blocks: columns.claims, x: columnWidth + COLUMN_GAP },
  ];
  const summary = sides
    .map(({ title, blocks }) => `${title}: ${blocks.map(describe).join("、")}`)
    .join("。");
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-2 gap-1 text-[13px] text-muted">
        {sides.map(({ title }) => (
          <span key={title}>{title}</span>
        ))}
      </div>
      <div ref={ref}>
        <svg
          viewBox={`0 0 ${width} ${HEIGHT}`}
          role="img"
          aria-label={`バランスシート。${summary}`}
          className="block w-full overflow-hidden rounded-lg"
          style={{ height: HEIGHT }}
        >
          {width > 0 &&
            sides.map(({ title, blocks, x }) => (
              <g key={title}>
                {blocks.map((block, index) => (
                  <BlockMark
                    key={block.label}
                    block={block}
                    x={x}
                    width={columnWidth}
                    gap={index === blocks.length - 1 ? 0 : BLOCK_GAP}
                  />
                ))}
              </g>
            ))}
        </svg>
      </div>
      <div className="grid grid-cols-2 gap-1">
        {sides.map(({ title, blocks }) => (
          <ul key={title} className="m-0 flex list-none flex-col gap-1 p-0 text-xs text-muted">
            {blocks.map((block) => (
              <li key={block.label} className="flex items-baseline gap-1.5">
                <span
                  aria-hidden
                  className={`size-2 shrink-0 rounded-[2px] ${block.series.swatch}`}
                />
                <span className="min-w-0">{block.label}</span>
              </li>
            ))}
          </ul>
        ))}
      </div>
    </div>
  );
}

function BlockMark({
  block,
  x,
  width,
  gap,
}: {
  block: Block;
  x: number;
  width: number;
  gap: number;
}) {
  const y = block.top * HEIGHT;
  const height = block.height * HEIGHT - gap;
  if (height < 1) return null;
  const amount = formatYen(block.amount);
  return (
    <Tip
      content={`${block.label} ${amount}・${formatPercent(block.height, "negative", 0)}`}
      render={<g />}
    >
      <rect x={x} y={y} width={width} height={height} className={block.series.fill} />
      {labelFits(block.label, amount, width, height) && (
        <text x={x + LABEL.padX} className={block.series.ink}>
          <tspan y={y + LABEL.padY + LABEL.line - 3} fontSize={LABEL.name}>
            {block.label}
          </tspan>
          <tspan
            x={x + LABEL.padX}
            y={y + LABEL.padY + LABEL.line * 2 - 3}
            fontSize={LABEL.amount}
            className="num font-semibold"
          >
            {amount}
          </tspan>
        </text>
      )}
    </Tip>
  );
}

function describe(block: Block) {
  return `${block.label} ${formatYen(block.amount)}`;
}
