import { useElementSize } from "@mantine/hooks";
import { useId } from "react";
import {
  LABEL,
  labelFits,
  place,
  type Block,
  type Columns,
  type Placed,
} from "../balance-chart.ts";
import { formatPercent, formatYen } from "../money.ts";
import { Tip } from "../ui.tsx";

const HEIGHT = 280;
const COLUMN_GAP = 24;
const CORNER = 8;
// A line between blocks, drawn over their shared edge so it takes no height
// from either.
const SEPARATOR = 1;
// The least a block is drawn, so a sliver of the total still shows.
const MIN_BLOCK = 3;

// The classic balance sheet: assets on the left, and on the right what they
// answer to, liabilities over net worth. Each block carries its name and
// amount when they fit. The legend always carries both, and the share.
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
      <div className="grid grid-cols-2 gap-6 text-[13px] text-muted">
        {sides.map(({ title }) => (
          <span key={title}>{title}</span>
        ))}
      </div>
      <div ref={ref}>
        <svg
          viewBox={`0 0 ${width} ${HEIGHT}`}
          role="img"
          aria-label={`バランスシート。${summary}`}
          className="block w-full"
          style={{ height: HEIGHT }}
        >
          {width > 0 &&
            sides.map(({ title, blocks, x }) => (
              <Column
                key={title}
                placed={place(blocks, HEIGHT, MIN_BLOCK)}
                x={x}
                width={columnWidth}
              />
            ))}
        </svg>
      </div>
      <div className="grid grid-cols-2 gap-6">
        {sides.map(({ title, blocks }) => (
          <ul key={title} className="m-0 flex list-none flex-col gap-1 p-0 text-xs text-muted">
            {blocks.map((block) => (
              <li key={block.label} className="flex items-baseline gap-1.5">
                <span
                  aria-hidden
                  className={`size-2 shrink-0 rounded-[2px] ${block.series.swatch}`}
                />
                <span className="min-w-0">
                  <span className="block">{block.label}</span>
                  <span className="num block">
                    <span className="text-ink">{formatYen(block.amount)}</span> {shareOf(block)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        ))}
      </div>
    </div>
  );
}

function Column({ placed, x, width }: { placed: Placed[]; x: number; width: number }) {
  const clip = useId();
  return (
    <g clipPath={`url(#${clip})`}>
      <clipPath id={clip}>
        <rect x={x} width={width} height={HEIGHT} rx={CORNER} />
      </clipPath>
      {placed.map(({ block, y, height }) => (
        <BlockMark key={block.label} block={block} x={x} y={y} width={width} height={height} />
      ))}
      {placed.slice(1).map(({ block, y }) => (
        <rect
          key={block.label}
          x={x}
          y={y - SEPARATOR / 2}
          width={width}
          height={SEPARATOR}
          className="pointer-events-none fill-surface"
        />
      ))}
    </g>
  );
}

function BlockMark({
  block,
  x,
  y,
  width,
  height,
}: {
  block: Block;
  x: number;
  y: number;
  width: number;
  height: number;
}) {
  const amount = formatYen(block.amount);
  return (
    <Tip content={`${block.label} ${amount}・${shareOf(block)}`} render={<g />}>
      <rect x={x} y={y} width={width} height={height} className={block.series.fill} />
      {labelFits(block.label, amount, width, height - SEPARATOR) && (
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

// A share too small to round to 0.1% still says it is there.
function shareOf(block: Block) {
  return block.share < 0.001 ? "0.1%未満" : formatPercent(block.share, "negative", 1);
}

function describe(block: Block) {
  return `${block.label} ${formatYen(block.amount)}`;
}
