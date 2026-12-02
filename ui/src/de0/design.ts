import { FONT_STACKS } from "../project/schema";
import { validateProject, serializeProject, type ValidatedProject } from "../project/validate";

export function luminance(hex: string): number | undefined {
  let bytes: number[];
  const color = hex.trim();
  if (/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(color)) {
    const digits = color.length <= 5 ? [...color.slice(1)].map(c => c+c).join("") : color.slice(1);
    bytes = digits.match(/../g)!.map(c => parseInt(c, 16));
    if (bytes.length === 4 && bytes.pop() !== 255) return undefined;
  } else {
    const rgb = /^rgb(a?)\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(1(?:\.0+)?))?\s*\)$/i.exec(color);
    if (!rgb || Boolean(rgb[1]) !== Boolean(rgb[5])) return undefined;
    bytes = rgb.slice(2,5).map(Number);
    if (bytes.some(c => c > 255)) return undefined;
  }
  const channels = bytes.map(byte => {
    const s = byte/255;
    return s <= .04045 ? s/12.92 : ((s+.055)/1.055)**2.4;
  });
  return channels[0]!*.2126 + channels[1]!*.7152 + channels[2]!*.0722;
}

export function contrast(a: string,b: string) {
  const x=luminance(a), y=luminance(b);
  if (x===undefined || y===undefined) return undefined;
  return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);
}

export function foreground(fill: string) {
  const black=contrast(fill,"#000"), white=contrast(fill,"#fff");
  if (black===undefined || white===undefined) return undefined;
  return black>=white ? "#000" : "#fff";
}

type Node = {type?:string; attributes?:Record<string,string>; components?:Node[]};
type Rule = {selectors:string[]; style:Record<string,string>};
export type Direction = "Architectural" | "Editorial";

export interface Theme {
  direction: Direction;
  palette: "Paper" | "Stone" | "Ink";
  heading: keyof typeof FONT_STACKS;
  body: keyof typeof FONT_STACKS;
  scale: "Quiet" | "Balanced" | "Expressive";
  density: "Compact" | "Comfortable" | "Spacious";
  width: "Narrow" | "Standard" | "Wide";
  radius: "Square" | "Soft" | "Rounded";
}

export function defaultTheme(direction: Direction): Theme {
  const editorial = direction === "Editorial";
  return {
    direction, palette: editorial ? "Paper" : "Stone",
    heading: editorial ? "Serif" : "System sans-serif", body: "System sans-serif",
    scale: editorial ? "Quiet" : "Balanced", density: editorial ? "Comfortable" : "Spacious",
    width: editorial ? "Narrow" : "Wide", radius: editorial ? "Soft" : "Square",
  };
}

export function resolveTheme(base: ValidatedProject, theme: Theme, resets: ReadonlySet<string> = new Set()) {
  const copy=JSON.parse(serializeProject(base)) as {pages:[{frames:[{component:Node}]}];styles:Rule[]};
  const root=copy.pages[0].frames[0].component;
  const reserved=new Set<string>();
  function visit(node:Node, fn:(node:Node)=>void) {
    fn(node);
    node.components?.forEach(child=>visit(child,fn));
  }
  visit(root,node=>{
    if(node.attributes?.id) reserved.add(node.attributes.id);
    const href=node.attributes?.href;
    if(href?.startsWith("#")) reserved.add(href.slice(1));
  });
  const editorial = theme.direction === "Editorial";
  const fill = { Paper: "#f7eedf", Stone: "#f3f5f3", Ink: "#223a3a" }[theme.palette];
  const scale = { Quiet: "1.9rem", Balanced: "2.4rem", Expressive: "3rem" }[theme.scale];
  const padding = { Compact: "1.5rem", Comfortable: "2.5rem", Spacious: "4rem" }[theme.density];
  const width = { Narrow: "40rem", Standard: "54rem", Wide: "66rem" }[theme.width];
  const radius = { Square: "0", Soft: "0.5rem", Rounded: "1.2rem" }[theme.radius];
  if (!fill || !scale || !padding || !width || !radius || !FONT_STACKS[theme.heading] || !FONT_STACKS[theme.body]) {
    throw Error("Choose supported design settings.");
  }
  const presets: Record<string, Record<string, string>> = {
    "ow-section": { "background-color": fill, color: foreground(fill)!, "padding-top": padding, "padding-bottom": padding },
    "ow-heading": { "font-family": FONT_STACKS[theme.heading], "font-size": scale, "text-align": editorial ? "center" : "left" },
    "ow-container": { "max-width": width, "margin-left": "auto", "margin-right": "auto" },
    "ow-paragraph": { "font-family": FONT_STACKS[theme.body], "max-width": editorial ? "36rem" : "48rem", "line-height": editorial ? "1.7" : "1.5", "margin-left": editorial ? "auto" : "0", "margin-right": "auto" },
    "ow-columns": { gap: { Compact: "0.75rem", Comfortable: "1.25rem", Spacious: "2rem" }[theme.density] },
    "ow-button": { "border-radius": radius },
  };
  const overrides: { id: string; type: string; property: string; value: string }[] = [];
  const rulesById = new Map<string, Rule[]>();
  for (const rule of copy.styles) {
    const id = rule.selectors[0]!.slice(1);
    const rules = rulesById.get(id) ?? [];
    rules.push(rule);
    rulesById.set(id, rules);
  }
  let sequence = 0;
  visit(root,node=>{
    const style=presets[node.type??""];
    if(!style)return;
    let id=node.attributes?.id;
    if(!id){do{id="de-"+(++sequence)}while(reserved.has(id)); reserved.add(id);node.attributes={...node.attributes,id};}
    const matches = rulesById.get(id) ?? [];
    const existing=Object.assign({},...matches.map(r=>r.style));
    const targetId = id;
    const pair = ["color", "background-color"];
    const retainPair = pair.some(key => Object.hasOwn(existing, key) && !resets.has(targetId + ":" + key));
    const additions = Object.fromEntries(Object.entries(style).filter(([key]) => {
      const value = existing[key];
      if (typeof value === "string") overrides.push({ id: targetId, type: node.type!, property: key, value });
      if (pair.includes(key) && retainPair) return false;
      return !Object.hasOwn(existing, key) || resets.has(targetId + ":" + key);
    }));
    const last=matches.at(-1);
    if(last) Object.assign(last.style, additions);
    else if(Object.keys(additions).length)copy.styles.push({selectors:["#"+id],style:additions});
  });
  const result=validateProject(copy);
  if(!result.ok)throw Error("This design exceeds the supported project limits.");
  return { project: result.project, overrides };
}

export function propose(base: ValidatedProject, direction: Direction): ValidatedProject {
  return resolveTheme(base, defaultTheme(direction)).project;
}
