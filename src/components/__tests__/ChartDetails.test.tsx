import { describe, it, expect, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { drawVolumeProfileOverlay } from "../VolumeProfileOverlay";
import VolumeProfile from "../VolumeProfile";
import ImbalanceHeatmap from "../ImbalanceHeatmap";
import ChartHeader, {type ChartReadout} from "../ChartHeader";

vi.mock("@/lib/i18n/provider", () => ({
  useI18n: () => ({ t: (key:string) => key, locale:"ru", timezone:"UTC" }),
}));

// Recharts owns the hit test. Check that the selected point is portalled
// to the panel heading, never painted inside the plotting area.
vi.mock("recharts", async () => {
  const {createPortal} = await import("react-dom");
  const {cloneElement} = await import("react");
  const wrap = ({children}: {children:React.ReactNode}) => children;
  const empty = () => null;
  return {
    ResponsiveContainer: wrap, BarChart: ({children}:{children:React.ReactNode}) => <section>{children}</section>,
    Bar:empty, XAxis:empty, YAxis:empty, Cell:empty, CartesianGrid:empty, ReferenceArea:empty, ReferenceLine:empty,
    Tooltip: ({portal,content}:{portal?:HTMLElement;content:React.ReactElement<Record<string,unknown>>}) => {
      const result = cloneElement(content, {active:true,payload:[{payload:{
        price:3554.25,volume:825.32,isPoc:true,isVa:true,pct:100,time:0,ratio:-0.146,
      }}]});
      return portal ? createPortal(result,portal) : result;
    },
  };
});

const level = {price:3554.25,volume:825.32,isPoc:true,isVa:true,pct:100};
const data = {levels:[level],binSize:1,poc:level.price,vah:3554.75,val:3553.75,totalVolume:825.32,
  valueAreaVolume:825.32,valueAreaPct:1,pocVolume:825.32};

describe("chart details", () => {
  it("hides the entire readout on gaps and outside the chart, keeping the market and cursor time", () => {
    const ref = createRef<ChartReadout>();
    const last = {t:60_000, o:3500, h:3510, l:3480, c:3495};
    render(<ChartHeader ref={ref} last={last} symbol="BTCUSDT" interval="5m" base="BTC"
      showProfile={false} onLeave={vi.fn()} fullscreen={null}>
      {time => <span>{time} Binance</span>}
    </ChartHeader>);
    const header = screen.getByRole("group");
    function noQuotes() {
      expect(header.querySelector("small")).toBeNull();
      expect(header).not.toHaveTextContent(/—|−5,00|%/);
      expect(header).toHaveTextContent("Binance");
    }
    noQuotes();
    act(() => ref.current?.update({time:last.t, price:last.c, candle:last}));
    expect(header).toHaveTextContent(/O\s*3 500,00.*C\s*3 495,00.*−5,00/);
    act(() => ref.current?.update({time:600_000, price:3510}));
    noQuotes();
    expect(header).toHaveTextContent("00:10");
    act(() => ref.current?.update({time:last.t, price:last.c, candle:last}));
    act(() => ref.current?.update());
    noQuotes();
  });

  it("pins the latest candle or the inspected profile and clears quotes on Escape", () => {
    const ref = createRef<ChartReadout>();
    const last = {t:60_000, o:3500, h:3510, l:3480, c:3495};
    render(<ChartHeader ref={ref} last={last} symbol="XAU/USD" interval="5m"
      showProfile onLeave={vi.fn()} fullscreen={null}/>);
    const header = screen.getByRole("group");
    const pin = () => fireEvent.click(screen.getByRole("button", {name:"Закрепить данные"}));
    pin();
    expect(ref.current?.anchor).toMatchObject({time:last.t, price:last.c});
    expect(header).toHaveTextContent(/C\s*3 495,00.*−5,00/);
    fireEvent.keyDown(window, {key:"Escape"});
    act(() => ref.current?.update({time:0, price:3554.25, profile:level}));
    expect(header).toHaveTextContent(/Профиль.*825,32.*POC.*VA/);
    expect(header).not.toHaveTextContent("—");
    pin();
    act(() => ref.current?.update());
    expect(header).toHaveTextContent(/Профиль.*Закреплено/);
    fireEvent.keyDown(window, {key:"Escape"});
    expect(header).not.toHaveTextContent(/3 495,00|Профиль/);
  });

  it("keeps the third decimal for yen quotes and does not round a move to zero", () => {
    const last = {t:0, o:157.024, h:157.031, l:157.02, c:157.027};
    const ref = createRef<ChartReadout>();
    render(<ChartHeader ref={ref} last={last} symbol="USD/JPY" interval="5m"
      showProfile={false} onLeave={vi.fn()} fullscreen={null}/>);
    act(() => ref.current?.update({time:last.t, price:last.c, candle:last}));
    expect(screen.getByRole("group")).toHaveTextContent(/157,024.*157,031.*157,020.*157,027.*\+0,003.*\+0,002%/);
  });

  it("only hits the painted width and height of a volume profile bar", () => {
    const ctx = document.createElement("canvas").getContext("2d")!;
    const hit = (mx:number,my:number) => drawVolumeProfileOverlay(ctx, p=>100-(p-level.price)*10,20,500,200,data,{hover:{mx,my}});
    expect(hit(488,100)).toEqual(level);
    expect(hit(418,100)).toBeUndefined();
    expect(hit(488,110)).toBeUndefined();
    expect(hit(525,100)).toBeUndefined();
  });

  it("places profile price, volume, percent and flags in the panel header", () => {
    render(<VolumeProfile data={data} loading={false} error={null}/>);
    const header = screen.getByText("of.volumeProfile").closest("header");
    expect(header).toHaveTextContent(/3 554,25.*825,32.*100,0%.*POC.*VA/);
    expect(document.querySelector("section")).not.toHaveTextContent("825,32");
  });

  it("places imbalance time, ratio and direction in the panel header", () => {
    render(<ImbalanceHeatmap data={{times:[0],ratio:[-.146],fullBid:[],fullAsk:[],nearBid:[],nearAsk:[],alerts:[]}}
      loading={false} error={null}/>);
    const header = screen.getByText("of.imbalanceTitle").closest("header");
    expect(header).toHaveTextContent(/01.01 00:00.*−0,146.*of.imbalanceBidDominance/);
    expect(document.querySelector("section")).not.toHaveTextContent("of.imbalanceBidDominance");
  });
});
